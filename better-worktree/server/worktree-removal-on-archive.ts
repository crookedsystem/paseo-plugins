import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  execCommand,
  type PluginHookContext,
  type PluginHookWorkspace,
} from "@getpaseo/plugin/server";

type PaseoApi = PluginHookContext["paseo"];

const WORKSPACE_PAGE_LIMIT = 200;

// Paseo deletes only worktrees it created itself, so a worktree made with `git worktree add` and then
// opened as a workspace stays on disk after its workspace is archived. This removes it with a plain
// `git worktree remove`, which refuses a worktree with modified or untracked files, and keeps the branch
// so Paseo's Restore can recreate it.
export async function removeWorktreeOfArchivedWorkspace(
  workspace: PluginHookWorkspace,
  { paseo, signal }: PluginHookContext,
) {
  try {
    const linkedWorktree = await findLinkedWorktree(workspace.cwd, signal);
    if (!linkedWorktree) {
      return;
    }
    const sharingWorkspaceName = await findActiveWorkspaceInside(
      linkedWorktree.path,
      workspace,
      paseo,
    );
    if (sharingWorkspaceName !== undefined) {
      console.log(
        `worktree kept on archive: ${linkedWorktree.path} is still used by workspace ${sharingWorkspaceName}`,
      );
      return;
    }
    await execCommand("git", ["worktree", "remove", linkedWorktree.path], {
      cwd: linkedWorktree.mainCheckout,
      signal,
    });
    console.log(`worktree removed on archive: ${linkedWorktree.path}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.log(`worktree kept on archive: ${workspace.cwd}: ${reason}`);
  }
}

// Returns undefined for a missing directory, a non-git directory, a main checkout, and a worktree Paseo
// created. Paseo removes its own worktrees after running their teardown commands, so removing one here
// would race it. Paseo marks those with paseo/worktree.json in the worktree's git admin directory.
async function findLinkedWorktree(cwd: string, signal: AbortSignal) {
  if (!existsSync(cwd)) {
    return undefined;
  }
  const { stdout } = await execCommand(
    "git",
    ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"],
    { cwd, signal },
  ).catch(() => ({ stdout: "" }));
  const [path, gitDir, commonGitDir] = stdout.split("\n").map((line) => line.trim());
  if (!path || !gitDir || !commonGitDir || resolve(gitDir) === resolve(commonGitDir)) {
    return undefined;
  }
  const isCreatedByPaseo = existsSync(join(gitDir, "paseo", "worktree.json"));
  if (isCreatedByPaseo) {
    return undefined;
  }
  return { path, mainCheckout: dirname(commonGitDir) };
}

async function findActiveWorkspaceInside(
  worktreePath: string,
  archivedWorkspace: PluginHookWorkspace,
  paseo: PaseoApi,
) {
  const isInsideWorktree = (directory: string) =>
    directory === worktreePath || directory.startsWith(`${worktreePath}/`);
  let cursor: string | undefined;
  do {
    const { entries, pageInfo } = await paseo.workspaces.list({
      // Not filtered by project: a subfolder of the worktree opened on its own becomes another project.
      filter: { includeBackground: true },
      page: { limit: WORKSPACE_PAGE_LIMIT, cursor },
    });
    const sharingWorkspace = entries.find(
      (entry) =>
        entry.id !== archivedWorkspace.id &&
        entry.workspaceDirectory !== undefined &&
        isInsideWorktree(resolve(entry.workspaceDirectory)),
    );
    if (sharingWorkspace) {
      return sharingWorkspace.name;
    }
    cursor = pageInfo.hasMore ? (pageInfo.nextCursor ?? undefined) : undefined;
  } while (cursor);
  return undefined;
}
