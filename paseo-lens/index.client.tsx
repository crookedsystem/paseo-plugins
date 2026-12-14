import type { PluginClientContext } from "@getpaseo/plugin/client";
import { registerReviewKeymap } from "./client/review-keymap";
import { ReviewScreen } from "./client/review-screen";

export default function contribute(client: PluginClientContext) {
  const removeKeymap = registerReviewKeymap(client);
  const removeScreen = client.addScreen({
    id: "review",
    title: "Paseo Lens",
    Component: ReviewScreen,
  });
  const reviewWorkspaceAction = "review-workspace";
  const removeReviewWorkspaceAction = client.addAction({
    id: reviewWorkspaceAction,
    title: "Review workspace changes",
    context: "workspace",
    icon: "GitCompare",
    run({ workspace, openScreen }) {
      openScreen({ screenId: "review", params: { workspaceId: workspace.id, target: "local" } });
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
    removeScreen();
    removeKeymap();
  };
}
