import { execCommand } from "@getpaseo/plugin/server";

const GIT_TIMEOUT_MS = 30_000;
const MAX_GIT_OUTPUT_BYTES = 4 * 1024 * 1024;

export function reviewGitEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of [
    "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX", "GIT_EXTERNAL_DIFF", "GIT_DIFF_OPTS",
  ]) {
    delete env[key];
  }
  return { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1" };
}

export function reviewGit(cwd: string, env = reviewGitEnvironment()) {
  return async (args: string[], options?: { encoding?: BufferEncoding; maxBuffer?: number }) => {
    const { stdout } = await execCommand("git", ["-c", "core.fsmonitor=false", ...args], {
      cwd, env,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      ...options,
    });
    return stdout;
  };
}

export type ReviewGit = ReturnType<typeof reviewGit>;

export function isGitObjectId(value: string): boolean {
  return /^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(value);
}

export function isRepositoryPath(path: string): boolean {
  return !path.includes("\0") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}
