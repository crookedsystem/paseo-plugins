import { existsSync } from "node:fs";
import { rmdir } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { execCommand, type PluginHookWorkspace, type PluginSettings } from "@getpaseo/plugin/server";
import type { archiveCleanupSettings, BranchDeletionConfirmation } from "../shared/archive-cleanup";
import { type BranchDeletionDecision, decideBranchDeletion, deleteBranch, isLocalBranch } from "./branch-deletion";
import { type PaseoWorkspaceRecord, readPaseoWorkspaceRecords } from "./paseo-workspace-registry";
import type { PendingArchiveCleanup, PendingArchiveCleanupStore } from "./pending-archive-cleanups";

// The app offers Undo for 6 seconds after an archive (WORKSPACE_ARCHIVE_UNDO_WINDOW_MS in Paseo
// 0.21.1). Waiting a little longer means an undone archive is seen as an active workspace again.
const UNDO_GRACE_PERIOD_MS = 10_000;

export type ArchiveCleanupSettingsStore = PluginSettings<(typeof archiveCleanupSettings)["schema"]>;

interface ArchiveCleanupOptions {
  workspacesFile: string;
  pendingCleanups: PendingArchiveCleanupStore;
  settings: ArchiveCleanupSettingsStore;
  // Called when a branch deletion waits for the user, so connected apps can show the question.
  announceBranchDeletionRequest(workspaceId: string): void;
  undoGracePeriodMs?: number;
}

// After a workspace is archived, cleans up what Paseo leaves on disk once the undo window has passed:
// - a worktree made with `git worktree add` and then opened as a workspace (Paseo removes only the
//   worktrees it created, including the ones this plugin placed), removed with `git worktree remove`;
// - the worktree's parent directory, when the removal left it empty;
// - the worktree's branch, when it is the branch Paseo recorded, after asking the user if it has
//   commits no remote has.
export function createArchiveCleanup(options: ArchiveCleanupOptions) {
  const { workspacesFile, pendingCleanups, settings, announceBranchDeletionRequest } = options;
  const undoGracePeriodMs = options.undoGracePeriodMs ?? UNDO_GRACE_PERIOD_MS;
  const stopController = new AbortController();
  const scheduledTimers = new Set<NodeJS.Timeout>();

  function scheduleAt(entry: PendingArchiveCleanup) {
    const delayMs = Math.max(0, Date.parse(entry.dueAt) - Date.now());
    const timer = setTimeout(() => {
      scheduledTimers.delete(timer);
      void runCleanup(entry);
    }, delayMs);
    scheduledTimers.add(timer);
  }

  async function runCleanup(entry: PendingArchiveCleanup) {
    try {
      await cleanUpArchivedWorktree(entry);
    } catch (error) {
      if (stopController.signal.aborted) return; // The entry stays in the store for the next start.
      console.log(`archive cleanup failed: ${entry.worktreeRoot}: ${describeError(error)}`);
      // If even this write fails, the entry is tried again on the next start.
      await pendingCleanups.remove(entry.workspaceId).catch(() => undefined);
    }
  }

  async function cleanUpArchivedWorktree(entry: PendingArchiveCleanup) {
    const { signal } = stopController;
    const records = await readPaseoWorkspaceRecords(workspacesFile);
    const record = records.find((candidate) => candidate.workspaceId === entry.workspaceId);
    if (!record?.archivedAt) {
      const reason = record ? "the workspace is no longer archived" : "the workspace record cannot be read";
      console.log(`worktree kept on archive: ${entry.worktreeRoot}: ${reason}`);
      await pendingCleanups.remove(entry.workspaceId);
      return;
    }
    if (Date.parse(record.archivedAt) + undoGracePeriodMs > Date.parse(entry.dueAt)) {
      // Archived again after an undo: the later archive saved its own entry and runs its own timer.
      return;
    }
    if (!entry.isCreatedByPaseo && existsSync(entry.worktreeRoot)) {
      const isRemoved = await removeHandMadeWorktree(entry, records, signal);
      if (!isRemoved) {
        await pendingCleanups.remove(entry.workspaceId);
        return;
      }
    }
    if (existsSync(entry.worktreeRoot)) {
      // A worktree Paseo created is still there when Paseo kept it (a failed teardown, uncommitted
      // changes, another workspace inside it) or has not finished removing it.
      console.log(`archive cleanup skipped: ${entry.worktreeRoot} is still on disk`);
      await pendingCleanups.remove(entry.workspaceId);
      return;
    }
    const cleanupSettings = await readCleanupSettings();
    if (cleanupSettings.shouldRemoveEmptyParentDirectory) {
      await removeEmptyParentDirectory(entry.worktreeRoot, entry.mainCheckout);
    }
    if (!cleanupSettings.shouldDeleteBranch) {
      await pendingCleanups.remove(entry.workspaceId);
      return;
    }
    const decision = await decideBranchDeletion(entry, signal);
    await applyBranchDeletionDecision(entry, decision);
  }

  async function applyBranchDeletionDecision(entry: PendingArchiveCleanup, decision: BranchDeletionDecision) {
    if (decision.kind === "needs-confirmation") {
      const { unpushedCommits, unpushedCommitCount } = decision;
      await pendingCleanups.save({ ...entry, state: "awaitingConfirmation", unpushedCommits, unpushedCommitCount });
      console.log(
        `branch kept until confirmed: ${decision.branch} has ${unpushedCommitCount} commit(s) on no remote or other branch`,
      );
      announceBranchDeletionRequest(entry.workspaceId);
      return;
    }
    if (decision.kind === "deleted") {
      console.log(`branch deleted on archive: ${decision.branch}`);
    } else {
      console.log(`branch kept on archive: ${decision.reason}`);
    }
    await pendingCleanups.remove(entry.workspaceId);
  }

  async function deleteConfirmedBranch(mainCheckout: string, branch: string) {
    const { signal } = stopController;
    try {
      if (!(await isLocalBranch(mainCheckout, branch, signal))) return "kept" as const;
      await deleteBranch(mainCheckout, branch, signal);
      console.log(`branch deleted on archive after confirmation: ${branch}`);
      return "deleted" as const;
    } catch (error) {
      // For example, the branch was checked out again in the meantime.
      console.log(`branch kept on archive: ${branch}: ${describeError(error)}`);
      return "kept" as const;
    }
  }

  async function readCleanupSettings() {
    const state = await settings.read();
    if (state.status === "ready") return state.values;
    console.log(`archive cleanup settings are invalid, using the defaults: ${state.error}`);
    return { shouldRemoveEmptyParentDirectory: true, shouldDeleteBranch: true };
  }

  return {
    // workspace.archive.after handler. Records the cleanup and returns at once: the daemon does not
    // wait for this hook, and a long-running hook would be cut off by its request timeout.
    async scheduleArchivedWorkspace(workspace: PluginHookWorkspace) {
      try {
        const entry = await describeArchivedWorktree(workspace, workspacesFile, undoGracePeriodMs);
        if (!entry) return;
        await pendingCleanups.save(entry);
        scheduleAt(entry);
      } catch (error) {
        console.log(`worktree kept on archive: ${workspace.cwd}: ${describeError(error)}`);
      }
    },

    // Picks up cleanups that were waiting or awaiting confirmation when the daemon last stopped.
    async resumePendingCleanups() {
      for (const entry of await pendingCleanups.readAll()) {
        if (entry.state === "waiting") scheduleAt(entry);
      }
    },

    async listBranchDeletionConfirmations(): Promise<BranchDeletionConfirmation[]> {
      const entries = await pendingCleanups.readAll();
      return entries
        .filter((entry) => entry.state === "awaitingConfirmation" && entry.checkedOutBranch !== null)
        .map((entry) => ({
          workspaceId: entry.workspaceId,
          workspaceName: entry.workspaceName,
          branch: entry.checkedOutBranch ?? "",
          mainCheckout: entry.mainCheckout,
          unpushedCommits: entry.unpushedCommits,
          unpushedCommitCount: entry.unpushedCommitCount,
        }));
    },

    async resolveBranchDeletion(workspaceId: string, shouldDelete: boolean) {
      const entries = await pendingCleanups.readAll();
      const entry = entries.find(
        (candidate) => candidate.workspaceId === workspaceId && candidate.state === "awaitingConfirmation",
      );
      if (!entry?.checkedOutBranch) return { outcome: "not-found" as const };
      const branch = entry.checkedOutBranch;
      const outcome = shouldDelete ? await deleteConfirmedBranch(entry.mainCheckout, branch) : "kept";
      if (!shouldDelete) console.log(`branch kept on archive: ${branch} was kept by the user`);
      await pendingCleanups.remove(workspaceId);
      return { outcome };
    },

    dispose() {
      stopController.abort();
      for (const timer of scheduledTimers) clearTimeout(timer);
      scheduledTimers.clear();
    },
  };
}

// Reads the worktree while its folder is still there. A worktree Paseo created is removed by Paseo
// right after this hook fires, so its branch may already be unreadable; the record's paths still are.
async function describeArchivedWorktree(
  workspace: PluginHookWorkspace,
  workspacesFile: string,
  undoGracePeriodMs: number,
): Promise<PendingArchiveCleanup | undefined> {
  const records = await readPaseoWorkspaceRecords(workspacesFile);
  const record = records.find((candidate) => candidate.workspaceId === workspace.id);
  if (!record || record.kind !== "worktree") {
    return undefined; // Main checkouts and plain directories are never touched.
  }
  const recordedWorktreeRoot = record.worktreeRoot ?? record.cwd;
  const checkout = await readLinkedWorktree(recordedWorktreeRoot);
  if (!checkout && existsSync(recordedWorktreeRoot)) {
    return undefined; // On disk, but git does not see a linked worktree there.
  }
  const worktreeRoot = checkout?.worktreeRoot ?? record.worktreeRoot;
  const mainCheckout = checkout?.mainCheckout ?? record.mainRepoRoot;
  if (!worktreeRoot || !mainCheckout) {
    console.log(`worktree kept on archive: ${record.cwd}: its worktree and repository paths are unknown`);
    return undefined;
  }
  const archivedAt = Date.parse(record.archivedAt ?? "") || Date.now();
  return {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    worktreeRoot,
    mainCheckout,
    savedBranch: record.branch,
    checkedOutBranch: checkout?.branch ?? null,
    isCreatedByPaseo: record.isPaseoOwnedWorktree,
    dueAt: new Date(archivedAt + undoGracePeriodMs).toISOString(),
    state: "waiting",
    unpushedCommits: [],
    unpushedCommitCount: 0,
  };
}

// Undefined for a missing directory, a non-git directory and a main checkout.
async function readLinkedWorktree(directory: string) {
  if (!existsSync(directory)) {
    return undefined;
  }
  const revParse = await execCommand(
    "git",
    ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"],
    { cwd: directory },
  ).catch(() => ({ stdout: "" }));
  const [worktreeRoot, gitDir, commonGitDir] = revParse.stdout.split("\n").map((line) => line.trim());
  if (!worktreeRoot || !gitDir || !commonGitDir || resolve(gitDir) === resolve(commonGitDir)) {
    return undefined;
  }
  const currentBranch = await execCommand("git", ["branch", "--show-current"], { cwd: directory }).catch(() => ({
    stdout: "",
  }));
  return {
    worktreeRoot,
    mainCheckout: dirname(commonGitDir),
    branch: currentBranch.stdout.trim() || null,
  };
}

// A plain `git worktree remove` refuses a worktree with modified or untracked files, a locked one and
// one with submodules. It is kept while another active workspace, in any project, has its directory
// inside it, because a subfolder opened on its own becomes another project.
async function removeHandMadeWorktree(
  entry: PendingArchiveCleanup,
  records: PaseoWorkspaceRecord[],
  signal: AbortSignal,
) {
  const sharingWorkspace = records.find(
    (record) =>
      record.workspaceId !== entry.workspaceId &&
      record.archivedAt === null &&
      isInsideDirectory(resolve(record.cwd), entry.worktreeRoot),
  );
  if (sharingWorkspace) {
    console.log(`worktree kept on archive: ${entry.worktreeRoot} is still used by workspace ${sharingWorkspace.cwd}`);
    return false;
  }
  try {
    await execCommand("git", ["worktree", "remove", entry.worktreeRoot], { cwd: entry.mainCheckout, signal });
    console.log(`worktree removed on archive: ${entry.worktreeRoot}`);
    return true;
  } catch (error) {
    if (signal.aborted) throw error;
    console.log(`worktree kept on archive: ${entry.worktreeRoot}: ${describeError(error)}`);
    return false;
  }
}

// rmdir removes only an empty directory, so a parent with other worktrees or files stays. The main
// checkout and the directories above it are never removed.
async function removeEmptyParentDirectory(worktreeRoot: string, mainCheckout: string) {
  const parentDirectory = dirname(worktreeRoot);
  if (isInsideDirectory(mainCheckout, parentDirectory)) {
    return;
  }
  try {
    await rmdir(parentDirectory);
    console.log(`empty worktree folder removed on archive: ${parentDirectory}`);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") {
      console.log(`worktree folder kept on archive: ${parentDirectory}: ${describeError(error)}`);
    }
  }
}

function isInsideDirectory(path: string, directory: string) {
  const relativePath = relative(directory, path);
  return relativePath === "" || (!relativePath.startsWith("..") && !relativePath.startsWith("/"));
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
