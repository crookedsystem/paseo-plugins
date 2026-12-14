import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { z } from "zod";
import { reviewHistory } from "../shared/history-rpc";
import type { reviewTarget } from "../shared/source-rpc";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];

export function HistoryPanel({ workspaceId, hostId, target, path, commit, colors, select }: {
  workspaceId: string;
  hostId: string;
  target: z.infer<typeof reviewTarget>;
  path: string | undefined;
  commit: string | undefined;
  colors: Colors;
  select(sha: string | undefined): void;
}) {
  const [scope, setScope] = useState<"repository" | "file">("repository");
  const load = useRpc(reviewHistory);
  const history = useInfiniteQuery({
    queryKey: ["paseo-lens", "history", hostId, workspaceId, target, scope === "file" ? path : undefined],
    queryFn: ({ pageParam }) => load({ workspaceId, target, offset: pageParam, path: scope === "file" ? path : undefined }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.kind === "history" ? page.nextOffset ?? undefined : undefined,
    enabled: scope === "repository" || !!path,
    retry: false,
  });
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ padding: 8, gap: 6, flexDirection: "row", flexWrap: "wrap" }}>
        <ReviewButton colors={colors} label="Current" run={() => select(undefined)} selected={!commit} />
        <ReviewButton colors={colors} label="Repository commits" run={() => setScope("repository")} selected={scope === "repository"} />
        <ReviewButton colors={colors} label="Selected file commits" run={() => setScope("file")} selected={scope === "file"} disabled={!path} />
      </View>
      <ScrollView contentContainerStyle={{ gap: 4, padding: 8 }}>
        {history.isPending && <Text style={{ color: colors.foregroundMuted }}>Reading history…</Text>}
        {history.isError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>History is unavailable.</Text>}
        {history.data?.pages.map((page) => page.kind === "history" ? page.commits.map((entry) => (
          <Pressable key={entry.sha} accessibilityRole="button" accessibilityState={{ selected: commit === entry.sha }}
            onPress={() => select(entry.sha)} style={{ padding: 8, backgroundColor: commit === entry.sha ? colors.surface2 : colors.surface1 }}>
            <Text style={{ color: colors.foreground }}>{entry.subject}</Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              {entry.sha.slice(0, 8)} · {entry.author} · {entry.date.slice(0, 10)}
            </Text>
          </Pressable>
        )) : <Text key="error" accessibilityRole="alert" style={{ color: colors.statusWarning }}>{page.message}</Text>)}
        {history.hasNextPage && (
          <ReviewButton colors={colors} label="Load more commits" run={() => void history.fetchNextPage()} disabled={history.isFetchingNextPage} />
        )}
      </ScrollView>
    </View>
  );
}
