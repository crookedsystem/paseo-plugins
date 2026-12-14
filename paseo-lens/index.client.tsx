import {
  type PluginClientContext,
  type PluginWorkspacePanelProps,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { registerReviewKeymap } from "./client/review-keymap";
import { ReviewScreen } from "./client/review-screen";

function openWorkspaceReview(
  workspaceId: string,
  openScreen: PluginWorkspacePanelProps["openScreen"],
) {
  openScreen({ screenId: "review", params: { workspaceId, target: "local" } });
}

function WorkspaceReviewLauncher({ workspaceId, openScreen, tab }: PluginWorkspacePanelProps) {
  const workspaceLayout = useWorkspaceLayout(workspaceId);
  const opened = useRef(false);
  const tabId = tab.id;

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;

    openWorkspaceReview(workspaceId, openScreen);
    // The review lives on its own screen, so the launcher tab has nothing to restore.
    workspaceLayout.close(tabId);
  }, [openScreen, tabId, workspaceId, workspaceLayout]);

  return null;
}

export default function contribute(client: PluginClientContext) {
  const removeKeymap = registerReviewKeymap(client);
  const removeScreen = client.addScreen({
    id: "review",
    title: "Paseo Lens",
    Component: ReviewScreen,
  });
  const removeLauncher = client.addWorkspacePanel({
    id: "review-workspace",
    title: "Paseo Lens",
    icon: "GitCompare",
    Component: WorkspaceReviewLauncher,
  });
  const reviewWorkspaceAction = "review-workspace";
  const removeReviewWorkspaceAction = client.addAction({
    id: reviewWorkspaceAction,
    title: "Review workspace changes",
    context: "workspace",
    icon: "GitCompare",
    run({ workspace, openScreen }) {
      openWorkspaceReview(workspace.id, openScreen);
    },
  });
  const removeReviewWorkspaceKeybinding = client.addKeybinding({
    action: reviewWorkspaceAction,
    combo: "Mod+Alt+R",
  });
  const removeLocal = client.addCommandCenterItem({
    id: "review-workspace",
    action: reviewWorkspaceAction,
    keywords: ["paseo lens", "git", "diff", "local"],
  });
  const removePullRequest = client.addCommandCenterItem({
    id: "review-pull-request",
    title: "Review GitHub PR",
    context: "workspace",
    icon: "GitPullRequest",
    keywords: ["paseo lens", "pull request", "open"],
    onSelect({ workspace, openScreen }) {
      openScreen({ screenId: "review", params: { workspaceId: workspace.id, target: "github" } });
    },
  });
  return () => {
    removePullRequest();
    removeLocal();
    removeReviewWorkspaceKeybinding();
    removeReviewWorkspaceAction();
    removeLauncher();
    removeScreen();
    removeKeymap();
  };
}
