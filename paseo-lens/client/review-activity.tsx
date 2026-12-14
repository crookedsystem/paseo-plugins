import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import type { GitHubFeedback } from "../shared/github-feedback";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];
export type ActivityTab = "Threads" | "Reviews";
export type ReviewThread = GitHubFeedback["threads"][number];

export function ReviewActivity({ colors, drafts, feedback, error, busy, tab, onTab, onOpen, refresh }: {
  colors: Colors;
  drafts: ReactNode;
  feedback: GitHubFeedback | undefined;
  error?: string;
  busy: boolean;
  tab: ActivityTab;
  onTab(tab: ActivityTab): void;
  onOpen(thread: ReviewThread): void;
  refresh(): void;
}) {
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View accessibilityRole="tablist" style={{ padding: 6, gap: 5, flexDirection: "row", flexWrap: "wrap" }}>
        {(["Threads", "Reviews"] as const).map((item) => (
          <ReviewButton key={item} colors={colors} label={item} tab selected={tab === item} run={() => onTab(item)} />
        ))}
        <ReviewButton colors={colors} label="Refresh review activity" iconOnly icon="RefreshCw" disabled={busy} run={refresh} />
      </View>
      {error && <Text accessibilityRole="alert" style={{ padding: 8, color: colors.statusWarning }}>{error}</Text>}
      <ScrollView contentContainerStyle={{ padding: 8, gap: 8 }} style={{ flex: 1 }}>
        {busy && !feedback && <Text style={{ color: colors.foregroundMuted }}>Reading GitHub reviews…</Text>}
        {tab === "Threads" ? (
          <>
            {drafts}
            {feedback?.threads.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No GitHub review threads.</Text>}
            {feedback?.threads.map((thread) => (
              <View key={thread.id} style={{ borderColor: colors.border, borderWidth: 1, padding: 8, gap: 8, borderRadius: 5 }}>
                <Text style={{ color: colors.foregroundMuted }}>GitHub · {thread.path}</Text>
                {thread.comments.map((comment) => (
                  <View key={comment.id} style={{ gap: 4 }}>
                    <Text style={{ color: colors.foregroundMuted }}>{comment.author ?? "Unknown author"} · {comment.createdAt.slice(0, 10)}</Text>
                    <Text selectable style={{ color: colors.foreground }}>{comment.body}</Text>
                  </View>
                ))}
                {thread.anchor && !thread.outdated
                  ? <ReviewButton colors={colors} label={`Open ${thread.path}:${thread.anchor.startLine}`} run={() => onOpen(thread)} />
                  : <Text style={{ color: colors.statusWarning }}>Outdated or unavailable line anchor</Text>}
              </View>
            ))}
          </>
        ) : (
          <>
            {feedback?.reviews.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No submitted GitHub reviews.</Text>}
            {feedback?.reviews.map((review) => (
              <View key={review.id} style={{ borderColor: colors.border, borderWidth: 1, padding: 8, gap: 4, borderRadius: 5 }}>
                <Text style={{ color: colors.foregroundMuted }}>
                  GitHub · {review.author ?? "Unknown author"} · {review.submittedAt?.slice(0, 10) ?? "Pending"}
                </Text>
                <Text style={{ color: colors.foreground }}>{review.state.toLowerCase().replace(/_/g, " ")}</Text>
                {review.body && <Text selectable style={{ color: colors.foreground }}>{review.body}</Text>}
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}
