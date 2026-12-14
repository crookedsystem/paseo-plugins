import { type PluginScreenProps, useHosts, useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { openReview, pullRequestUrl } from "../shared/review";

export function ReviewScreen(props: PluginScreenProps) {
  const { host, params, theme } = props;
  const { workspaceId, target } = params;
  if (!workspaceId?.trim() || (target !== "local" && target !== "github")) {
    return (
      <Text style={{ padding: 20, color: theme.colors.foreground }}>
        Start a review from the Command Center in a Git workspace.
      </Text>
    );
  }
  return <ReviewSession key={JSON.stringify([host.id, workspaceId, target])} {...props} />;
}

function ReviewSession({ theme, layout, params, host }: PluginScreenProps) {
  const { colors } = theme;
  const { workspaceId, target } = params;
  const github = target === "github";
  const online = useHosts().some((entry) => entry.serverId === host.id && entry.status === "online");
  const [url, setUrl] = useState("");
  const [submitted, setSubmitted] = useState<string>();
  const valid = pullRequestUrl.safeParse(url).success;
  const load = useRpc(openReview);
  const review = useQuery({
    queryKey: ["paseo-lens", host.id, workspaceId, target, submitted],
    queryFn: () => load({ workspaceId, pullRequest: submitted }),
    enabled: online && (!github || !!submitted),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    networkMode: "always",
  });
  const result = review.isError
    ? { kind: "unavailable" as const, message: "Cannot reach the review service. Check the host connection and try again." }
    : review.data;
  const busy = review.isFetching;
  const unavailable = result?.kind === "unavailable";
  const action = github && !submitted ? "Open PR" : "Refresh";
  const disabled = !online || busy || (github && !valid);

  function renderResult() {
    if (!online) {
      return <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>Workspace host disconnected.</Text>;
    }
    if (busy) {
      return <Text style={{ color: colors.foregroundMuted }}>Contacting the workspace host…</Text>;
    }
    if (unavailable) {
      return <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{result.message}</Text>;
    }
    if (!result) return null;

    return (
      <View style={{ backgroundColor: colors.surface1, padding: 16, gap: 8, borderRadius: 10 }}>
        <Text style={{ color: colors.foregroundMuted }}>{result.workspace}</Text>
        <Text selectable style={{ color: colors.foreground, fontSize: 17, fontWeight: "600" }}>
          {result.kind === "local" ? `HEAD · ${result.head}` : result.title}
        </Text>
        <Text style={{ color: colors.foregroundMuted }}>
          {result.kind === "local"
            ? "Local diffs are not available yet."
            : "PR files are not available yet. Your checkout is unchanged."}
        </Text>
      </View>
    );
  }

  function submit() {
    if (disabled) return;
    if (github && url.trim() !== submitted) setSubmitted(url.trim());
    else void review.refetch();
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.surface0 }} keyboardShouldPersistTaps="handled">
      <View style={{ padding: layout.compact ? 16 : 28, gap: 14, width: "100%", maxWidth: 680, alignSelf: "center" }}>
        <Text style={{ color: colors.foregroundMuted }}>{host.label}</Text>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 22, fontWeight: "600" }}>
          {github ? "Review GitHub PR" : "Workspace review"}
        </Text>
        {github && (
          <>
            <TextInput
              accessibilityLabel="GitHub pull request URL"
              placeholder="https://github.com/owner/repo/pull/123"
              placeholderTextColor={colors.foregroundMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              value={url}
              onChangeText={(value) => {
                setUrl(value);
                setSubmitted(undefined);
              }}
              onSubmitEditing={submit}
              style={{ color: colors.foreground, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: 12 }}
            />
            {!valid && <Text style={{ color: colors.foregroundMuted }}>Enter a full github.com pull request URL.</Text>}
          </>
        )}
        {renderResult()}
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={submit}
          style={{ alignSelf: "flex-start", backgroundColor: colors.accent, borderRadius: 8, padding: 13, opacity: disabled ? 0.5 : 1 }}
        >
          <Text style={{ color: colors.accentForeground, fontWeight: "600" }}>
            {unavailable ? "Retry" : action}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
