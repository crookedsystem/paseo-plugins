import { execCommand } from "@getpaseo/plugin/server";
import type { GitHubReviewDetails } from "../shared/github-review";

export async function readGitHubPatch(review: GitHubReviewDetails, path: string): Promise<string> {
  const file = review.files.find((entry) => entry.path === path);
  if (!file || file.binary) return "";
  const paths = file.previousPath ? [file.previousPath, file.path] : [file.path];
  const { stdout } = await execCommand("git", [
    "--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames",
    review.comparisonBaseSha, review.headSha, "--", ...paths,
  ], { cwd: review.worktree, maxBuffer: 4 * 1024 * 1024, timeout: 7500 });
  return stdout;
}
