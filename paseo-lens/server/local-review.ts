import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LocalReviewFile, LocalReviewSnapshot } from "../shared/local-review";
import { reviewGit, reviewGitEnvironment } from "./review-git";

const DIFF_STATUS = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  T: "type-changed",
} as const;

export async function readLocalReview(workspaceDirectory: string): Promise<LocalReviewSnapshot> {
  const capture = await captureLocalReview(workspaceDirectory);
  await capture.dispose();
  return capture.snapshot;
}

export async function captureLocalReview(workspaceDirectory: string) {
  const environment = reviewGitEnvironment();
  const run = reviewGit(workspaceDirectory, environment);
  const [headOutput, indexOutput, objectsOutput, configKeys] = await Promise.all([
    run(["rev-parse", "--verify", "HEAD^{commit}"]),
    run(["rev-parse", "--path-format=absolute", "--git-path", "index"]),
    run(["rev-parse", "--path-format=absolute", "--git-path", "objects"]),
    run(["config", "--null", "--name-only", "--list"]),
  ]);
  const head = headOutput.trim();
  const temp = await mkdtemp(join(tmpdir(), "paseo-lens-local-"));
  const dispose = () => rm(temp, { recursive: true, force: true });

  try {
    const index = join(temp, "index");
    const objects = join(temp, "objects");
    await mkdir(objects);
    const snapshotEnv = {
      ...environment,
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objectsOutput.replace(/\n$/, "")),
    };
    const snapshotGit = reviewGit(workspaceDirectory, snapshotEnv);
    try {
      const source = indexOutput.replace(/\n$/, "");
      const metadata = await stat(source);
      await copyFile(source, index);
      // Keep Git's racily-clean check active for files touched when the source index was written.
      await utimes(index, metadata.atime, Math.floor(metadata.mtimeMs / 1000));
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
      await snapshotGit(["read-tree", head]);
    }

    // Stage into the disposable index to freeze the final worktree bytes, including new files.
    // Disable repository hooks and external clean filters for this read-only capture.
    await snapshotGit([
      "-c", "core.splitIndex=false",
      "-c", `core.hooksPath=${temp}`,
      ...disabledCleanFilters(configKeys),
      "add", "--all",
    ]);
    const diff = await snapshotGit([
      "-c", "core.quotePath=true", "-c", "diff.suppressBlankEmpty=false",
      "diff", "--cached", "--find-renames", "--raw", "--numstat", "--patch", "-z",
      "--no-abbrev", "--full-index", "--no-ext-diff", "--no-textconv", "--no-color",
      "--src-prefix=a/", "--dst-prefix=b/", "--submodule=short", "--ignore-submodules=dirty",
      "--unified=3", head, "--",
    ]);
    const files = parseDiff(diff);
    const snapshot = { head, files, fingerprint: fingerprint([head, ...files.map((file) => file.fingerprint)]) };
    return { snapshot, git: snapshotGit, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

export type LocalReviewCapture = Awaited<ReturnType<typeof captureLocalReview>>;

function disabledCleanFilters(configKeys: string): string[] {
  const drivers = new Set<string>();
  for (const key of configKeys.split("\0")) {
    const driver = /^filter\.(.+)\.(?:clean|required|process)$/.exec(key)?.[1];
    if (driver) drivers.add(driver);
  }
  return [...drivers].flatMap((driver) => [
    "-c", `filter.${driver}.clean=`,
    "-c", `filter.${driver}.process=`,
    "-c", `filter.${driver}.required=false`,
  ]);
}

function parseDiff(diff: string): LocalReviewFile[] {
  if (!diff) return [];
  const patchStart = diff.indexOf("\0\0diff --git ");
  if (patchStart < 0) throw new Error("Git did not return a complete worktree diff.");

  const metadata = diff.slice(0, patchStart).split("\0");
  const patches = diff.slice(patchStart + 2).split(/(?<=\n)(?=diff --git )/);
  const files = [];
  let field = 0;
  let patch = 0;

  while (metadata[field]?.startsWith(":")) {
    const [beforeMode, afterMode, beforeObject, afterObject, statusCode] = metadata[field++].slice(1).split(" ");
    const status = DIFF_STATUS[statusCode[0] as keyof typeof DIFF_STATUS];
    if (!status) throw new Error("Git returned an unsupported worktree change status.");
    const firstPath = metadata[field++];
    const previousPath = status === "renamed" ? firstPath : undefined;
    const path = previousPath ? metadata[field++] : firstPath;
    if (!path) throw new Error("Git omitted a worktree change path.");

    // Git reports a type change as one metadata entry and two consecutive patch blocks.
    const patchCount = status === "type-changed" ? 2 : 1;
    const filePatch = patches.slice(patch, patch + patchCount).join("");
    patch += patchCount;
    files.push({
      path, previousPath, status,
      beforeOid: objectId(beforeObject),
      afterOid: objectId(afterObject),
      fingerprint: fingerprint([path, previousPath, status, beforeMode, afterMode, beforeObject, afterObject]),
      patch: filePatch,
    });
  }

  const counts = files.map((file) => {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(metadata[field++] ?? "");
    if (!match) throw new Error("Git omitted a worktree change's line counts.");
    const [, added, removed, path] = match;
    const matchesPath = file.previousPath
      ? !path && metadata[field++] === file.previousPath && metadata[field++] === file.path
      : path === file.path;
    if (!matchesPath) throw new Error("Git returned inconsistent worktree change paths.");

    const binary = added === "-" || removed === "-";
    return { ...file, additions: binary ? 0 : Number(added), deletions: binary ? 0 : Number(removed), binary };
  });
  if (patch !== patches.length || field !== metadata.length) {
    throw new Error("Git did not return a complete worktree diff.");
  }
  return counts;
}

function objectId(value: string): string | null {
  return /^0+$/.test(value) ? null : value;
}

function fingerprint(values: (string | undefined)[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
