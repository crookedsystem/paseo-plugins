import type { RpcInput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import type { openReview, Review } from "../shared/review";

interface Workspace {
  id: string;
  name: string;
  title?: string | null;
  projectKind: string;
  workspaceDirectory?: string;
  archivingAt?: string | null;
}

export async function readReview(
  { workspaceId, pullRequest }: RpcInput<typeof openReview>,
  workspace: Workspace | null,
  run = execCommand,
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
  try {
    const { stdout } = await run("git", ["rev-parse", "--short", "HEAD"], { cwd, timeout: 5000 });
    if (!pullRequest) return { kind: "local", workspace: name, head: stdout.trim() };
  } catch {
    return { kind: "unavailable", message: "Cannot read HEAD. Check Git and open a checkout with a commit." };
  }

  try {
    const { stdout } = await run("gh", ["pr", "view", pullRequest, "--json", "title", "--jq", ".title"], {
      cwd,
      timeout: 10000,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
    return { kind: "github", workspace: name, title: stdout.trim() };
  } catch {
    // CLI errors can contain private remote URLs and local paths.
    return {
      kind: "unavailable",
      message: "Cannot open this PR. Check the URL, GitHub CLI sign-in and repository access on the host.",
    };
  }
}
