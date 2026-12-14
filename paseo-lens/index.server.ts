import type { PluginServerContext } from "@getpaseo/plugin/server";
import { disposeGitHubReviews } from "./server/github-review";
import { readReview } from "./server/read-review";
import { openReview } from "./shared/review";

export default function contribute(server: PluginServerContext) {
  server.handle(openReview, async (input, { paseo }) => {
    // Resolve the directory on this host. Screen parameters can be edited in the URL.
    const workspace = await paseo.workspaces.ref(input.workspaceId).refresh();
    return readReview(input, workspace);
  });
  return disposeGitHubReviews;
}
