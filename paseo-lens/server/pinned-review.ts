import type { z } from "zod";
import { resolvePinnedGitHubReview } from "./github-review";
import type { GitHubReviewDetails } from "../shared/github-review";
import type { reviewTarget } from "../shared/source-rpc";
import type { Workspace } from "./read-review";
import { withLocalSourceCapture } from "./source-text";

export type ReviewTarget = z.infer<typeof reviewTarget>;
export type PinnedReview =
  | { kind: "local"; directory: string; revision: string; snapshot: string }
  | { kind: "github"; directory: string; revision: string; pullRequest: GitHubReviewDetails };

export async function withPinnedReview<T>(
  workspaceId: string, workspace: Workspace | null, target: ReviewTarget,
  use: (review: PinnedReview) => Promise<T>,
): Promise<T | undefined> {
  if (workspace?.id !== workspaceId || !workspace.workspaceDirectory || workspace.archivingAt || workspace.projectKind !== "git") {
    return;
  }
  const directory = workspace.workspaceDirectory;
  if (target.kind === "local") {
    return withLocalSourceCapture(workspaceId, target.snapshot, ({ snapshot }) =>
      use({ kind: "local", directory, revision: snapshot.head, snapshot: target.snapshot }));
  }
  const pullRequest = await resolvePinnedGitHubReview(directory, target.pullRequest, target.head, target.base);
  if (!pullRequest) return;
  return use({ kind: "github", directory: pullRequest.worktree, revision: pullRequest.headSha, pullRequest });
}
