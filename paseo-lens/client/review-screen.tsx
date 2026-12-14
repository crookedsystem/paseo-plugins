import { type PluginScreenProps, useHosts, useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { openReview, pullRequestUrl } from "../shared/review";
import { ReviewLayout } from "./review-layout";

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

    return <Text style={{ color: colors.foregroundMuted }}>
      {result.kind === "local" ? "Local diffs are not available yet." : "PR files are not available yet."}
    </Text>;
  }

  function submit() {
    if (disabled) return;
    if (github && url.trim() !== submitted) setSubmitted(url.trim());
    else void review.refetch();
  }

  const loadedPR = online && result?.kind === "github" ? result : undefined;
  const loadedLocal = online && result?.kind === "local" ? result : undefined;
  const prParts = loadedPR && submitted ? new URL(submitted).pathname.split("/") : undefined;
  const title = loadedPR?.title ?? (github ? "Open GitHub pull request" : "Current changes");
  const subtitle = prParts
    ? `${prParts[1]}/${prParts[2]} · GitHub pull request`
    : [loadedLocal?.workspace, loadedLocal && `HEAD · ${loadedLocal.head}`, host.label].filter(Boolean).join(" · ");

  function clearPullRequest() {
    setUrl("");
    setSubmitted(undefined);
  }

  return (
    <ReviewLayout
      theme={theme} hostCompact={layout.compact} title={title} subtitle={subtitle} number={prParts?.[4]}
      primary={{ label: unavailable ? "Retry" : action, run: submit, disabled }}
      overflow={github
        ? [{ label: "Change pull request", run: clearPullRequest }]
        : [{ label: "Refresh workspace", run: submit }]}
      files={<Text style={{ color: colors.foregroundMuted, padding: 12 }}>Changed files will appear here when available.</Text>}
      review={<Text style={{ color: colors.foregroundMuted, padding: 12 }}>No review activity to show.</Text>}
    >
      <ScrollView keyboardShouldPersistTaps="handled">
        <View style={{ padding: 14, gap: 12, minWidth: 0 }}>
          {github && !loadedPR && (
            <>
              <TextInput
                accessibilityLabel="GitHub pull request URL"
                placeholder="https://github.com/owner/repo/pull/123"
                placeholderTextColor={colors.foregroundMuted}
                autoCapitalize="none" autoCorrect={false} keyboardType="url"
                value={url}
                onChangeText={(value) => { setUrl(value); setSubmitted(undefined); }}
                onSubmitEditing={submit}
                style={{ color: colors.foreground, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: 12 }}
              />
              {!valid && <Text style={{ color: colors.foregroundMuted }}>Enter a full github.com pull request URL.</Text>}
            </>
          )}
          {renderResult()}
        </View>
      </ScrollView>
    </ReviewLayout>
  );
}
