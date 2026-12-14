import type { z } from "zod";
import type { GitHubReviewDetails } from "../shared/github-review";
import type { reviewTarget } from "../shared/source-rpc";
import { readReview, type Workspace } from "./read-review";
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
  const lookup = await readReview({ workspaceId, pullRequest: target.pullRequest }, workspace);
  if (lookup.kind !== "github" || lookup.pullRequest.headSha !== target.head || lookup.pullRequest.comparisonBaseSha !== target.base) {
    return;
  }
  return use({
    kind: "github", directory: lookup.pullRequest.worktree, revision: lookup.pullRequest.headSha, pullRequest: lookup.pullRequest,
  });
}
