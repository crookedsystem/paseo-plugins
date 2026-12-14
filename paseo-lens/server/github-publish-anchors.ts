import type { execCommand } from "@getpaseo/plugin/server";
import type { GitHubPublishComment } from "../shared/github-publish";
import type { GitHubReviewDetails } from "../shared/github-review";
import { GitHubApiError } from "./github-api";

export async function reviewCommentPayload(
  review: GitHubReviewDetails,
  comments: GitHubPublishComment[],
  run: typeof execCommand,
) {
  const patches = new Map<string, string>();
  const payloads = [];
  for (const comment of comments) {
    const file = review.files.find((entry) => entry.path === comment.path ||
      (comment.side === "old" && entry.previousPath === comment.path));
    const expected = comment.side === "old" ? review.comparisonBaseSha : review.headSha;
    if (!file || file.binary || comment.revision !== expected) throw unavailableAnchor();

    const paths = file.previousPath ? [file.path, file.previousPath] : [file.path];
    let patch = patches.get(file.path);
    if (patch === undefined) {
      try {
        ({ stdout: patch } = await run("git", [
          "--literal-pathspecs", "diff", "--find-renames", "--no-color", "--no-ext-diff", "--no-textconv",
          "--unified=3", review.comparisonBaseSha, review.headSha, "--", ...paths,
        ], { cwd: review.worktree, timeout: 10000, maxBuffer: 16 * 1024 * 1024 }));
      } catch {
        throw unavailableAnchor();
      }
      patches.set(file.path, patch);
    }
    const insideHunk = [...patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)]
      .some((hunk) => {
        const index = comment.side === "old" ? 1 : 3;
        const start = Number(hunk[index]);
        const count = Number(hunk[index + 1] ?? 1);
        return comment.startLine >= start && comment.endLine < start + count;
      });
    if (!insideHunk) throw unavailableAnchor();

    const side = comment.side === "old" ? "LEFT" : "RIGHT";
    payloads.push({
      path: file.path,
      body: comment.body,
      side,
      line: comment.endLine,
      ...(comment.startLine === comment.endLine ? {} : { start_line: comment.startLine, start_side: side }),
    });
  }
  return payloads;
}

function unavailableAnchor(): GitHubApiError {
  return new GitHubApiError("A selected draft is outside the pinned pull request diff. Its text is still saved locally.");
}
