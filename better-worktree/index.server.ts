import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { listBaseBranches } from "./server/base-branches";
import { nameBranchFromFirstPrompt } from "./server/branch-name-from-prompt";
import {
  placeWorktree,
  previewWorktreePaths,
  readDefaultWorktreePathTemplate,
} from "./server/worktree-path";
import {
  createWorktreePathOverrides,
  readWorktreePathOverride,
} from "./server/worktree-path-overrides";
import { resolvePaseoHome, resolvePaseoWorkspacesFile } from "./server/paseo-workspace-registry";
import { createPendingArchiveCleanupStore } from "./server/pending-archive-cleanups";
import { createArchiveCleanup } from "./server/worktree-removal-on-archive";
import {
  archiveCleanupSettings,
  branchDeletionRequestsSubscription,
  listBranchDeletionConfirmationsRpc,
  resolveBranchDeletionRpc,
} from "./shared/archive-cleanup";
import { listBaseBranchesRpc } from "./shared/base-branches";
import { previewWorktreePathRpc, worktreePathSettings } from "./shared/worktree-path";

// When a worktree is created with a first prompt but no branch name, the branch is named from that prompt
// before the worktree exists. Every new worktree is placed at the path template chosen on the New workspace
// screen, or else at the default template from the plugin settings. Once the undo window after an
// archive has passed, the plugin removes a clean worktree Paseo did not create, the parent directory the
// removal left empty, and the worktree's branch, asking the app first when the branch has unpushed work.
export default function contribute(server: PluginServerContext) {
  const worktreePathSettingsStore = server.registerSettings(worktreePathSettings);
  const worktreePathOverrides = createWorktreePathOverrides();
  server.handle(previewWorktreePathRpc, (input, { paseo }) => previewWorktreePaths(input, paseo));
  server.handle(listBaseBranchesRpc, (input, { paseo }) => listBaseBranches(input, paseo));

  const removeWorkspaceHook = server.addHook(
    "workspace.create.before",
    async ({ request }, context) => {
      const worktreePathOverride = readWorktreePathOverride(request);
      const namedWorktree = await nameBranchFromFirstPrompt(request, context, () =>
        worktreePathOverride ?? readDefaultWorktreePathTemplate(worktreePathSettingsStore),
      );
      await worktreePathOverrides.remember(
        namedWorktree?.request ?? request,
        context,
        worktreePathOverride,
        namedWorktree?.sourceCheckout,
      );
      return namedWorktree?.request;
    },
  );
  const removePlacementHook = server.addHook("worktree.create.before", async ({ request }) => {
    const worktreePathTemplate =
      worktreePathOverrides.take(request.sourceCheckout, request.branch) ??
      (await readDefaultWorktreePathTemplate(worktreePathSettingsStore));
    return placeWorktree(request, worktreePathTemplate);
  });
  const archiveCleanup = createArchiveCleanupWithRequests(server);
  const removeArchiveHook = server.addHook("workspace.archive.after", ({ workspace }) =>
    archiveCleanup.scheduleArchivedWorkspace(workspace),
  );
  return () => {
    removeWorkspaceHook();
    removePlacementHook();
    removeArchiveHook();
    archiveCleanup.dispose();
    worktreePathOverrides.dispose();
  };
}

// Branch deletion requests reach every connected app through a subscription. An app that connects later
// is told once that requests are still waiting.
function createArchiveCleanupWithRequests(server: PluginServerContext) {
  const requestListeners = new Set<(workspaceId: string) => void>();
  const paseoHome = resolvePaseoHome();
  const archiveCleanup = createArchiveCleanup({
    workspacesFile: resolvePaseoWorkspacesFile(paseoHome),
    pendingCleanups: createPendingArchiveCleanupStore(
      join(paseoHome, "plugin-data", "better-worktree", "pending-archive-cleanups.json"),
    ),
    settings: server.registerSettings(archiveCleanupSettings),
    announceBranchDeletionRequest: (workspaceId) => {
      for (const notifyListener of requestListeners) notifyListener(workspaceId);
    },
  });
  server.handle(branchDeletionRequestsSubscription, (_input, { push, signal }) => {
    const notifyListener = (workspaceId: string) => void push({ workspaceId });
    requestListeners.add(notifyListener);
    signal.addEventListener("abort", () => requestListeners.delete(notifyListener));
    // One event is enough: the screen it opens lists every waiting request.
    void archiveCleanup.listBranchDeletionConfirmations().then(([firstConfirmation]) => {
      if (firstConfirmation) notifyListener(firstConfirmation.workspaceId);
    });
  });
  server.handle(listBranchDeletionConfirmationsRpc, async () => ({
    confirmations: await archiveCleanup.listBranchDeletionConfirmations(),
  }));
  server.handle(resolveBranchDeletionRpc, ({ workspaceId, shouldDelete }) =>
    archiveCleanup.resolveBranchDeletion(workspaceId, shouldDelete),
  );
  archiveCleanup.resumePendingCleanups().catch((error: unknown) => {
    console.log(`pending archive cleanups not resumed: ${error instanceof Error ? error.message : String(error)}`);
  });
  return archiveCleanup;
}
