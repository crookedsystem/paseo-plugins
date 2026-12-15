import { execCommand } from "@getpaseo/plugin/server";

export function githubApiOptions(cwd: string) {
  return {
    cwd,
    env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    timeout: 20000,
    maxBuffer: 16 * 1024 * 1024,
  };
}

export class GitHubApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export async function readGitHubJson(
  cwd: string,
  args: string[],
  run = execCommand,
): Promise<unknown> {
  let stdout: string;
  try {
    ({ stdout } = await run("gh", ["api", "--hostname", "github.com", ...args], githubApiOptions(cwd)));
  } catch (error) {
    throw describeGitHubError(error);
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new GitHubApiError("GitHub returned an unreadable response. Try again.");
  }
}

export function describeGitHubError(error: unknown): GitHubApiError {
  const message = error instanceof Error ? error.message : "";
  const status = Number(/HTTP (\d{3})/i.exec(message)?.[1]) || undefined;
  if (status === 401 || /gh auth login|ENOENT/i.test(message)) {
    return new GitHubApiError("GitHub CLI authentication is unavailable. Sign in on the workspace host.", status);
  }
  if (status === 403 || status === 404) {
    return new GitHubApiError("The GitHub account on this host cannot access this operation or pull request.", status);
  }
  if (status === 422) {
    return new GitHubApiError("GitHub rejected the request. Check that the pull request and its selected lines are current.", status);
  }
  return new GitHubApiError("Could not complete the GitHub request. Check the host connection and try again.", status);
}
