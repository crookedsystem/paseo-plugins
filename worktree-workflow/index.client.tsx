import type { PluginClientContext } from "@getpaseo/plugin/client";
import { NEW_WORKTREE_SCREEN_ID, NewWorktreeScreen, toNewWorktreeScreenParams } from "./client/new-worktree-screen";
import { WorktreeField } from "./client/worktree-field";
import { WorktreePathSettingsScreen } from "./client/worktree-path-settings-screen";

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
  return () => {
    removeWorktreeField();
    removeWorktreePathSettings();
    removeNewWorktreeScreen();
    removeNewWorktreeCommand();
  };
}
