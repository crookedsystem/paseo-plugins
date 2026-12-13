import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ArchiveCleanupSettingsScreen } from "./client/archive-cleanup-settings-screen";
import { BranchDeletionScreen, isBranchDeletionScreenOpen } from "./client/branch-deletion-screen";
import { NEW_WORKTREE_SCREEN_ID, NewWorktreeScreen, toNewWorktreeScreenParams } from "./client/new-worktree-screen";
import { WorktreeField } from "./client/worktree-field";
import { WorktreePathSettingsScreen } from "./client/worktree-path-settings-screen";
import { BRANCH_DELETION_SCREEN_ID, branchDeletionRequestsSubscription } from "./shared/archive-cleanup";

export default function contribute(client: PluginClientContext) {
  const removeWorktreeField = client.addNewWorkspaceItem({
    id: "worktree",
    Component: WorktreeField,
  });
  const removeWorktreePathSettings = client.addSettingsScreen({
    id: "worktree-path",
    title: "Worktree path",
    icon: "FolderTree",
    Component: WorktreePathSettingsScreen,
  });
  const removeNewWorktreeScreen = client.addScreen({
    id: NEW_WORKTREE_SCREEN_ID,
    title: "New worktree",
    Component: NewWorktreeScreen,
  });
  // A workspace item, so the screen knows which project and branch it was opened from.
  const removeNewWorktreeCommand = client.addCommandCenterItem({
    id: "new-worktree",
    title: "New worktree",
    icon: "GitBranchPlus",
    keywords: ["worktree", "branch", "base"],
    context: "workspace",
    onSelect({ workspace, openScreen }) {
      openScreen({ screenId: NEW_WORKTREE_SCREEN_ID, params: toNewWorktreeScreenParams(workspace) });
    },
  });
  const removeArchiveCleanupSettings = client.addSettingsScreen({
    id: "archive-cleanup",
    title: "Archive cleanup",
    icon: "Archive",
    Component: ArchiveCleanupSettingsScreen,
  });
  const removeBranchDeletionScreen = client.addScreen({
    id: BRANCH_DELETION_SCREEN_ID,
    title: "Delete branches",
    Component: BranchDeletionScreen,
  });
  // The daemon asks here when an archived worktree's branch has commits no remote has. An open screen
  // reloads its own list, so opening it again would only stack a duplicate.
  const branchDeletionRequests = client.subscribe(branchDeletionRequestsSubscription, {}, () => {
    if (!isBranchDeletionScreenOpen()) client.openScreen({ screenId: BRANCH_DELETION_SCREEN_ID });
  });
  return () => {
    removeWorktreeField();
    removeArchiveCleanupSettings();
    removeBranchDeletionScreen();
    branchDeletionRequests();
    removeWorktreePathSettings();
    removeNewWorktreeScreen();
    removeNewWorktreeCommand();
  };
}
