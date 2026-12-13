import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { PluginHookWorkspace } from "@getpaseo/plugin/server";
import { createPendingArchiveCleanupStore } from "./pending-archive-cleanups";
import { type ArchiveCleanupSettingsStore, createArchiveCleanup } from "./worktree-removal-on-archive";

// Git needs an identity to commit, and the test must not depend on the machine's git config.
Object.assign(process.env, {
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
});

interface WorkspaceRecordFixture {
  workspaceId: string;
  cwd: string;
  kind: string;
  archivedAt: string | null;
  branch: string | null;
  worktreeRoot: string | null;
  mainRepoRoot: string | null;
  isPaseoOwnedWorktree: boolean;
}

let sandbox: string;
let mainCheckout: string;
let workspacesFile: string;
let pendingFile: string;
let workspaceRecords: WorkspaceRecordFixture[];
let announcedWorkspaceIds: string[];
let cleanup: ReturnType<typeof createArchiveCleanup>;

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function saveWorkspaceRecords() {
  writeFileSync(workspacesFile, JSON.stringify(workspaceRecords));
}

function settingsStore(values = { shouldRemoveEmptyParentDirectory: true, shouldDeleteBranch: true }) {
  return {
    read: async () => ({ status: "ready" as const, revision: "1", values }),
    subscribe: () => () => {},
  } as ArchiveCleanupSettingsStore;
}

function createCleanup(settings = settingsStore()) {
  return createArchiveCleanup({
    workspacesFile,
    pendingCleanups: createPendingArchiveCleanupStore(pendingFile),
    settings,
    announceBranchDeletionRequest: (workspaceId) => announcedWorkspaceIds.push(workspaceId),
    undoGracePeriodMs: 0,
  });
}

// Adds a worktree for a new branch under <sandbox>/repo__worktrees and records it as an archived workspace.
function addArchivedWorktree(
  branch: string,
  { isPaseoOwnedWorktree = false, isPushed = true }: { isPaseoOwnedWorktree?: boolean; isPushed?: boolean } = {},
) {
  const worktreeRoot = join(sandbox, "repo__worktrees", branch.replaceAll("/", "-"));
  git(mainCheckout, "worktree", "add", "-b", branch, worktreeRoot);
  git(worktreeRoot, "commit", "--allow-empty", "-m", `work on ${branch}`);
  if (isPushed) git(worktreeRoot, "push", "-q", "origin", branch);
  const workspaceId = `wks_${branch.replaceAll("/", "_")}`;
  workspaceRecords.push({
    workspaceId,
    cwd: worktreeRoot,
    kind: "worktree",
    archivedAt: new Date().toISOString(),
    branch,
    worktreeRoot,
    mainRepoRoot: mainCheckout,
    isPaseoOwnedWorktree,
  });
  saveWorkspaceRecords();
  const workspace = { id: workspaceId, projectId: "prj", cwd: worktreeRoot, name: branch, archivedAt: null, metadata: {} };
  return { worktreeRoot, workspace: workspace as unknown as PluginHookWorkspace };
}

async function archiveAndWaitForCleanup(workspace: PluginHookWorkspace) {
  await cleanup.scheduleArchivedWorkspace(workspace);
  await waitForPendingCleanups((entries) => entries.every((entry) => entry.state !== "waiting"));
}

async function waitForPendingCleanups(isSettled: (entries: { state: string }[]) => boolean) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const entries = existsSync(pendingFile) ? JSON.parse(readFileSync(pendingFile, "utf8")) : [];
    if (isSettled(entries)) return entries;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("pending cleanups did not settle");
}

function isLocalBranch(branch: string) {
  return git(mainCheckout, "branch", "--list", branch) !== "";
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "better-worktree-"));
  const origin = join(sandbox, "origin.git");
  git(sandbox, "init", "-q", "--bare", "-b", "main", origin);
  mainCheckout = join(sandbox, "repo");
  git(sandbox, "clone", "-q", origin, mainCheckout);
  git(mainCheckout, "commit", "--allow-empty", "-m", "base");
  git(mainCheckout, "push", "-q", "origin", "main");
  const paseoHome = join(sandbox, "paseo-home");
  mkdirSync(join(paseoHome, "projects"), { recursive: true });
  workspacesFile = join(paseoHome, "projects", "workspaces.json");
  pendingFile = join(paseoHome, "plugin-data", "better-worktree", "pending-archive-cleanups.json");
  workspaceRecords = [
    {
      workspaceId: "wks_main",
      cwd: mainCheckout,
      kind: "local_checkout",
      archivedAt: null,
      branch: "main",
      worktreeRoot: null,
      mainRepoRoot: mainCheckout,
      isPaseoOwnedWorktree: false,
    },
  ];
  saveWorkspaceRecords();
  announcedWorkspaceIds = [];
  cleanup = createCleanup();
});

afterEach(() => {
  cleanup.dispose();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("archive cleanup", () => {
  it("removes the last hand-made worktree, its empty parent folder and its pushed branch", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/last");

    await archiveAndWaitForCleanup(workspace);

    assert.equal(existsSync(worktreeRoot), false);
    assert.equal(existsSync(join(sandbox, "repo__worktrees")), false);
    assert.equal(isLocalBranch("feat/last"), false);
  });

  it("keeps a parent folder that still holds another worktree", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/first");
    const { worktreeRoot: siblingRoot } = addArchivedWorktree("feat/sibling");
    workspaceRecords.find((record) => record.cwd === siblingRoot)!.archivedAt = null;
    saveWorkspaceRecords();

    await archiveAndWaitForCleanup(workspace);

    assert.equal(existsSync(worktreeRoot), false);
    assert.equal(existsSync(siblingRoot), true);
  });

  it("asks before deleting a branch with unpushed commits and deletes it once confirmed", async () => {
    const { workspace } = addArchivedWorktree("feat/unpushed", { isPushed: false });

    await archiveAndWaitForCleanup(workspace);

    assert.equal(isLocalBranch("feat/unpushed"), true);
    assert.deepEqual(announcedWorkspaceIds, [workspace.id]);
    const [confirmation] = await cleanup.listBranchDeletionConfirmations();
    assert.equal(confirmation?.branch, "feat/unpushed");
    assert.equal(confirmation?.unpushedCommitCount, 1);
    assert.match(confirmation?.unpushedCommits[0] ?? "", /work on feat\/unpushed$/);

    assert.deepEqual(await cleanup.resolveBranchDeletion(workspace.id, true), { outcome: "deleted" });
    assert.equal(isLocalBranch("feat/unpushed"), false);
    assert.deepEqual(await cleanup.listBranchDeletionConfirmations(), []);
  });

  it("keeps a branch the user chose to keep", async () => {
    const { workspace } = addArchivedWorktree("feat/keep", { isPushed: false });
    await archiveAndWaitForCleanup(workspace);

    assert.deepEqual(await cleanup.resolveBranchDeletion(workspace.id, false), { outcome: "kept" });
    assert.equal(isLocalBranch("feat/keep"), true);
  });

  it("leaves a worktree Paseo created for Paseo to remove", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/paseo-made", { isPaseoOwnedWorktree: true });

    await archiveAndWaitForCleanup(workspace);

    assert.equal(existsSync(worktreeRoot), true);
    assert.equal(isLocalBranch("feat/paseo-made"), true);
  });

  it("cleans up after Paseo removed a worktree it created", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/paseo-removed", { isPaseoOwnedWorktree: true });
    const slowCleanup = createArchiveCleanup({
      workspacesFile,
      pendingCleanups: createPendingArchiveCleanupStore(pendingFile),
      settings: settingsStore(),
      announceBranchDeletionRequest: () => {},
      undoGracePeriodMs: 300,
    });
    try {
      await slowCleanup.scheduleArchivedWorkspace(workspace);
      git(mainCheckout, "worktree", "remove", worktreeRoot); // what Paseo does during the wait
      await waitForPendingCleanups((entries) => entries.length === 0);
    } finally {
      slowCleanup.dispose();
    }

    assert.equal(existsSync(join(sandbox, "repo__worktrees")), false);
    assert.equal(isLocalBranch("feat/paseo-removed"), false);
  });

  it("does nothing when the archive was undone before the cleanup ran", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/undone");
    workspaceRecords.find((record) => record.workspaceId === workspace.id)!.archivedAt = null;
    saveWorkspaceRecords();

    await archiveAndWaitForCleanup(workspace);

    assert.equal(existsSync(worktreeRoot), true);
    assert.equal(isLocalBranch("feat/undone"), true);
  });

  it("waits for the undo window of a later archive when the workspace was archived, restored and archived again", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/rearchived");
    const record = workspaceRecords.find((candidate) => candidate.workspaceId === workspace.id)!;
    const slowCleanup = createArchiveCleanup({
      workspacesFile,
      pendingCleanups: createPendingArchiveCleanupStore(pendingFile),
      settings: settingsStore(),
      announceBranchDeletionRequest: () => {},
      undoGracePeriodMs: 600,
    });
    try {
      await slowCleanup.scheduleArchivedWorkspace(workspace);
      record.archivedAt = null; // undo
      saveWorkspaceRecords();
      await new Promise((resolve) => setTimeout(resolve, 300));
      record.archivedAt = new Date().toISOString(); // archive again
      saveWorkspaceRecords();
      await slowCleanup.scheduleArchivedWorkspace(workspace);

      // The first archive's deadline has passed, the second archive's has not.
      await new Promise((resolve) => setTimeout(resolve, 450));
      assert.equal(existsSync(worktreeRoot), true);
      assert.equal(isLocalBranch("feat/rearchived"), true);

      await waitForPendingCleanups((entries) => entries.length === 0);
    } finally {
      slowCleanup.dispose();
    }

    assert.equal(existsSync(worktreeRoot), false);
    assert.equal(isLocalBranch("feat/rearchived"), false);
  });

  it("keeps the branch when git has a different branch checked out than Paseo recorded", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/recorded");
    git(worktreeRoot, "switch", "-q", "-c", "feat/switched");
    git(worktreeRoot, "push", "-q", "origin", "feat/switched");

    await archiveAndWaitForCleanup(workspace);

    assert.equal(existsSync(worktreeRoot), false);
    assert.equal(isLocalBranch("feat/recorded"), true);
    assert.equal(isLocalBranch("feat/switched"), true);
  });

  it("keeps the parent folder and the branch when both settings are off", async () => {
    cleanup.dispose();
    cleanup = createCleanup(settingsStore({ shouldRemoveEmptyParentDirectory: false, shouldDeleteBranch: false }));
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/settings-off");

    await archiveAndWaitForCleanup(workspace);

    assert.equal(existsSync(worktreeRoot), false);
    assert.equal(existsSync(join(sandbox, "repo__worktrees")), true);
    assert.equal(isLocalBranch("feat/settings-off"), true);
  });

  it("finishes a cleanup that was still waiting when the daemon stopped", async () => {
    const { worktreeRoot, workspace } = addArchivedWorktree("feat/restart");
    cleanup.dispose();
    const stoppedCleanup = createArchiveCleanup({
      workspacesFile,
      pendingCleanups: createPendingArchiveCleanupStore(pendingFile),
      settings: settingsStore(),
      announceBranchDeletionRequest: () => {},
      undoGracePeriodMs: 60_000,
    });
    await stoppedCleanup.scheduleArchivedWorkspace(workspace);
    stoppedCleanup.dispose();
    const [waitingEntry] = JSON.parse(readFileSync(pendingFile, "utf8"));
    writeFileSync(pendingFile, JSON.stringify([{ ...waitingEntry, dueAt: new Date().toISOString() }]));

    cleanup = createCleanup();
    await cleanup.resumePendingCleanups();
    await waitForPendingCleanups((entries) => entries.length === 0);

    assert.equal(existsSync(worktreeRoot), false);
    assert.equal(isLocalBranch("feat/restart"), false);
  });
});
