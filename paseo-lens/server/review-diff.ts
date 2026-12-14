import { createHash } from "node:crypto";
import type { LocalReviewFile } from "../shared/local-review";
import type { ReviewGit } from "./review-git";

const DIFF_STATUS = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  T: "type-changed",
} as const;

export async function readReviewDiff(
  git: ReviewGit, command: "diff" | "diff-tree", revisionArgs: string[],
): Promise<LocalReviewFile[]> {
  const diff = await git([
    "-c", "core.quotePath=true", "-c", "diff.suppressBlankEmpty=false",
    command, "--find-renames", "--raw", "--numstat", "--patch", "-z",
    "--no-abbrev", "--full-index", "--no-ext-diff", "--no-textconv", "--no-color",
    "--src-prefix=a/", "--dst-prefix=b/", "--submodule=short", "--ignore-submodules=dirty",
    "--unified=3", ...revisionArgs, "--",
  ]);
  return parseDiff(diff);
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

export function fingerprint(values: (string | undefined)[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
