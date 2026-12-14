import { copyFile, mkdir, mkdtemp, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LocalReviewSnapshot } from "../shared/local-review";
import { fingerprint, readReviewDiff } from "./review-diff";
import { reviewGit, reviewGitEnvironment } from "./review-git";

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
    const files = await readReviewDiff(snapshotGit, "diff", ["--cached", head]);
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
