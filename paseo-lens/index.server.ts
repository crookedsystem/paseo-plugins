import type { PluginServerContext } from "@getpaseo/plugin/server";
import { disposeGitHubReviews } from "./server/github-review";
import { readGitHubPatch } from "./server/read-patch";
import { filePatch } from "./shared/file-patch";
import { readReview } from "./server/read-review";
import { openReview } from "./shared/review";

export default function contribute(server: PluginServerContext) {
  server.handle(openReview, async (input, { paseo }) => {
    // Resolve the directory on this host. Screen parameters can be edited in the URL.
    const workspace = await paseo.workspaces.ref(input.workspaceId).refresh();
    return readReview(input, workspace);
  });
  server.handle(filePatch, async ({ workspaceId, pullRequest, path, head, base }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    const review = await readReview({ workspaceId, pullRequest }, workspace);
    if (review.kind !== "github" || review.pullRequest.headSha !== head || review.pullRequest.comparisonBaseSha !== base) {
      return { kind: "unavailable", message: "The pinned pull request revision is unavailable." } as const;
    }
    try {
      return { kind: "patch", text: await readGitHubPatch(review.pullRequest, path) } as const;
    } catch {
      return { kind: "unavailable", message: "Could not read the diff for this file." } as const;
    }
  });
  return disposeGitHubReviews;
}
