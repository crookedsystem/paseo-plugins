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
  const removeLocal = client.addCommandCenterItem({
    id: "review-workspace",
    title: "Review workspace changes",
    context: "workspace",
    icon: "GitCompare",
    keywords: ["paseo lens", "git", "diff", "local"],
    onSelect({ workspace, openScreen }) {
      openScreen({ screenId: "review", params: { workspaceId: workspace.id, target: "local" } });
    },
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
    removeScreen();
    removeKeymap();
  };
}
