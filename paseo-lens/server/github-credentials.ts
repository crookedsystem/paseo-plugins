import type { execCommand } from "@getpaseo/plugin/server";
import { GitHubApiError, githubApiOptions } from "./github-api";

export async function bindGitHubCredentials(
  cwd: string,
  run: typeof execCommand,
): Promise<typeof execCommand> {
  let token: string;
  try {
    const { stdout } = await run("gh", ["auth", "token", "--hostname", "github.com"], githubApiOptions(cwd));
    token = stdout.trim();
  } catch {
    throw new GitHubApiError("GitHub CLI authentication is unavailable. Sign in on the workspace host.");
  }
  if (!token || /\s/.test(token)) throw new GitHubApiError("GitHub CLI did not provide an active credential on the host.");
  return (command, args, options) => command === "gh"
    ? run(command, args, { ...options, env: { ...options?.env, GH_TOKEN: token } })
    : run(command, args, options);
}
