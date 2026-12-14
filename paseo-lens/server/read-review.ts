import type { RpcInput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import type { openReview, Review } from "../shared/review";

import { GitHubReviewError, readGitHubReview } from "./github-review";

interface Workspace {
  id: string;
  name: string;
  title?: string | null;
  projectKind: string;
  workspaceDirectory?: string;
  archivingAt?: string | null;
}

export async function readReview(
  { workspaceId, pullRequest, refreshPullRequest }: RpcInput<typeof openReview>,
  workspace: Workspace | null,
  run = execCommand,
  lookupPullRequest = readGitHubReview,
): Promise<Review> {
  if (
    !workspace?.workspaceDirectory ||
    workspace.id !== workspaceId ||
    workspace.archivingAt ||
    workspace.projectKind !== "git"
  ) {
    return { kind: "unavailable", message: "Open a Git workspace on this host and start the review again." };
  }

  const cwd = workspace.workspaceDirectory;
  const name = workspace.title || workspace.name;
  if (pullRequest) {
    try {
      const details = await lookupPullRequest(cwd, pullRequest, refreshPullRequest);
      return { kind: "github", workspace: name, pullRequest: details };
    } catch (error) {
      return {
        kind: "unavailable",
        message: error instanceof GitHubReviewError ? error.message : "Cannot open this pull request on the workspace host.",
      };
    }
  }

  try {
    const { stdout } = await run("git", ["rev-parse", "--short", "HEAD"], { cwd, timeout: 5000 });
    return { kind: "local", workspace: name, head: stdout.trim() };
  } catch {
    return { kind: "unavailable", message: "Cannot read HEAD. Check Git and open a checkout with a commit." };
  }
}
