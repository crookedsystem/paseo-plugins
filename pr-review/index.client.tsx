import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ReviewScreen } from "./client/review-screen";

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({
    id: "review",
    title: "Code review",
    Component: ReviewScreen,
  });
  const removeLocal = client.addCommandCenterItem({
    id: "review-workspace",
    title: "Review workspace changes",
    context: "workspace",
    icon: "GitCompare",
    keywords: ["git", "diff", "local"],
    onSelect({ workspace, openScreen }) {
      openScreen({ screenId: "review", params: { workspaceId: workspace.id, target: "local" } });
    },
  });
  const removePullRequest = client.addCommandCenterItem({
    id: "review-pull-request",
    title: "Review GitHub PR",
    context: "workspace",
    icon: "GitPullRequest",
    keywords: ["pull request", "open"],
    onSelect({ workspace, openScreen }) {
      openScreen({ screenId: "review", params: { workspaceId: workspace.id, target: "github" } });
    },
  });
  return () => {
    removePullRequest();
    removeLocal();
    removeScreen();
  };
}
