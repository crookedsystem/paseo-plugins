import { type PluginScreenProps, useHosts, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Linking, ScrollView, Text, TextInput, View } from "react-native";
import { githubReviewTarget } from "../shared/github-review";
import { openReview, type Review } from "../shared/review";
import { reviewSource, type reviewTarget } from "../shared/source-rpc";
import type { SourceLocation } from "../shared/source-text";
import type { z } from "zod";
import { SourceView } from "./source-view";
import { filePatch } from "../shared/file-patch";
import { DiffView, type DiffMode, type LinePosition } from "./diff-view";
import { ChangedFiles } from "./changed-files";
import { ReviewButton, ReviewLayout } from "./review-layout";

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
  const [diffMode, setDiffMode] = useState<DiffMode>("Unified");
  const [sourceLocation, setSourceLocation] = useState<SourceLocation>();
  const [activeLines, setActiveLines] = useState<Record<string, LinePosition>>({});
  const [selectedPath, setSelectedPath] = useState<string>();
  const [openCodeSignal, setOpenCodeSignal] = useState(0);
  const [url, setUrl] = useState("");
  const [submitted, setSubmitted] = useState<string>();
  const valid = githubReviewTarget.safeParse(url).success;
  const load = useRpc(openReview);
  const queryKey = ["paseo-lens", host.id, workspaceId, target, submitted];
  const queryClient = useQueryClient();
  const review = useQuery({
    queryKey,
    queryFn: () => load({ workspaceId, pullRequest: submitted }),
    enabled: online && (!github || !!submitted),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    networkMode: "always",
  });
  const [changedPaths, setChangedPaths] = useState<Set<string>>(new Set());
  const refreshLocal = useMutation({
    mutationFn: () => load({ workspaceId }),
    onSuccess(next) {
      if (next.kind !== "local") return;
      const previous = queryClient.getQueryData<Review>(queryKey);
      if (previous?.kind === "local") {
        const fingerprints = new Map(previous.snapshot.files.map((file) => [file.path, file.fingerprint]));
        setChangedPaths((current) => new Set(next.snapshot.files
          .filter((file) => fingerprints.get(file.path) !== file.fingerprint || current.has(file.path))
          .map((file) => file.path)));
      }
      queryClient.setQueryData(queryKey, next);
    },
  });
  const updateRevision = useMutation({
    mutationFn: (pullRequest: string) => load({ workspaceId, pullRequest, refreshPullRequest: true }),
    onSuccess(next, requested) {
      if (next.kind === "github") {
        queryClient.setQueryData(["paseo-lens", host.id, workspaceId, target, requested], next);
      }
    },
  });
  const result = review.isError
    ? { kind: "unavailable" as const, message: "Cannot reach the review service. Check the host connection and try again." }
    : review.data;
  const busy = review.isFetching || updateRevision.isPending || refreshLocal.isPending;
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
      {result.kind === "local"
        ? result.snapshot.files.length
          ? `${result.snapshot.files.length} changed files`
          : "Clean worktree. There are no changes against HEAD."
        : `${result.pullRequest.files.length} changed files`}
    </Text>;
  }

  function submit() {
    if (disabled) return;
    if (github && url.trim() !== submitted) setSubmitted(url.trim());
    else if (!github && review.data?.kind === "local") {
      setSourceLocation(undefined);
      refreshLocal.mutate();
    }
    else void review.refetch();
  }

  const loadedPR = online && result?.kind === "github" ? result.pullRequest : undefined;
  const loadedLocal = online && result?.kind === "local" ? result : undefined;
  const stale = loadedPR?.changedHead || loadedPR?.changedBase;
  const title = loadedPR?.title ?? (github ? "Open GitHub pull request" : "Current changes");
  const subtitle = loadedPR
    ? [loadedPR.draft ? "Draft" : loadedPR.state.toLowerCase(), loadedPR.repository, `${loadedPR.headSha.slice(0, 8)} → ${loadedPR.baseRef}`, loadedPR.author].filter(Boolean).join(" · ")
    : [loadedLocal?.workspace, loadedLocal && `HEAD ${loadedLocal.snapshot.head.slice(0, 8)} → Worktree snapshot`, host.label].filter(Boolean).join(" · ");

  const changedFiles = loadedPR?.files ?? loadedLocal?.snapshot.files;
  const selectedFile = changedFiles?.find((file) => file.path === selectedPath || file.previousPath === selectedPath)
    ?? changedFiles?.[0];

  const loadPatch = useRpc(filePatch);
  const patchQuery = useQuery({
    queryKey: ["paseo-lens", "patch", host.id, workspaceId, submitted, loadedPR?.headSha, loadedPR?.comparisonBaseSha, selectedFile?.path],
    queryFn: () => loadPatch({
      workspaceId, pullRequest: submitted!, head: loadedPR!.headSha, base: loadedPR!.comparisonBaseSha, path: selectedFile!.path,
    }),
    enabled: online && !!loadedPR && !!selectedFile && !selectedFile.binary,
    staleTime: Infinity,
    retry: false,
  });
  const localPatch = loadedLocal?.snapshot.files.find((file) => file.path === selectedFile?.path)?.patch;
  const patch = localPatch ?? (patchQuery.data?.kind === "patch" ? patchQuery.data.text : undefined);
  const patchError = patchQuery.data?.kind === "unavailable" ? patchQuery.data.message
    : patchQuery.isError ? "The workspace host could not read the diff." : undefined;
  const pinnedTarget: z.infer<typeof reviewTarget> | undefined =
    loadedPR && submitted ? { kind: "github", pullRequest: submitted, head: loadedPR.headSha, base: loadedPR.comparisonBaseSha }
      : loadedLocal ? { kind: "local", snapshot: loadedLocal.snapshot.fingerprint } : undefined;
  const loadSource = useRpc(reviewSource);
  const sourceQuery = useQuery({
    queryKey: ["paseo-lens", "source", host.id, workspaceId, pinnedTarget, sourceLocation],
    queryFn: () => loadSource({ workspaceId, target: pinnedTarget!, location: sourceLocation! }),
    enabled: !!pinnedTarget && !!sourceLocation && online,
    staleTime: Infinity,
    retry: false,
  });
  const lineKey = JSON.stringify([loadedPR?.headSha ?? loadedLocal?.snapshot.head, selectedFile?.path]);

  function selectFile(path: string) {
    setSourceLocation(undefined);
    setSelectedPath(path);
    setChangedPaths((current) => new Set([...current].filter((changed) => changed !== path)));
    setOpenCodeSignal((signal) => signal + 1);
  }

  function clearPullRequest() {
    updateRevision.reset();
    setUrl("");
    setSubmitted(undefined);
    setSelectedPath(undefined);
    setSourceLocation(undefined);
  }

  return (
    <ReviewLayout
      theme={theme} hostCompact={layout.compact} title={title} subtitle={subtitle} number={loadedPR?.number.toString()}
      primary={{
        label: stale ? "Open latest revision" : unavailable ? "Retry" : action,
        run: stale && submitted ? () => updateRevision.mutate(submitted) : submit,
        disabled,
      }}
      overflow={github
        ? [
            { label: "Change pull request", run: clearPullRequest },
            ...(loadedPR ? [
              { label: "Check for updates", run: submit },
              { label: "Open on GitHub", run: () => { void Linking.openURL(loadedPR.url); } },
            ] : []),
          ]
        : [{ label: "Refresh workspace", run: submit }]}
      openCodeSignal={openCodeSignal}
      files={changedFiles
        ? <ChangedFiles files={changedFiles} colors={colors} selected={selectedFile?.path} updated={changedPaths} onSelect={selectFile} />
        : <Text style={{ color: colors.foregroundMuted, padding: 12 }}>Changed files will appear here when available.</Text>}
      review={<Text style={{ color: colors.foregroundMuted, padding: 12 }}>No review activity to show.</Text>}
    >
      {sourceLocation && online ? (
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ padding: 8, gap: 6, flexDirection: "row", alignItems: "center", flexWrap: "wrap", borderBottomWidth: 1, borderColor: colors.border }}>
            <ReviewButton colors={colors} label="Back to diff" run={() => setSourceLocation(undefined)} />
            <Text style={{ color: colors.foreground, flexShrink: 1 }}>
              {sourceQuery.data?.kind === "text" ? sourceQuery.data.path : sourceLocation.path}
              {` · ${sourceLocation.side === "old" ? "Base" : "Target"} · ${sourceLocation.line}:${sourceLocation.column}`}
            </Text>
          </View>
          {sourceQuery.data?.kind === "text" ? <SourceView {...sourceQuery.data} colors={colors} />
            : <Text accessibilityRole={sourceQuery.isFetching ? undefined : "alert"} style={{ color: colors.foregroundMuted, padding: 12 }}>
              {sourceQuery.isFetching ? "Reading source…" : sourceQuery.data?.kind === "unavailable" ? sourceQuery.data.message : "Source is unavailable."}
            </Text>}
        </View>
      ) : <ScrollView keyboardShouldPersistTaps="handled">
        <View style={{ padding: 14, gap: 12, minWidth: 0 }}>
          {github && !loadedPR && (
            <>
              <TextInput
                accessibilityLabel="GitHub pull request URL or number"
                placeholder="https://github.com/owner/repo/pull/123"
                placeholderTextColor={colors.foregroundMuted}
                autoCapitalize="none" autoCorrect={false} keyboardType="default"
                value={url}
                onChangeText={(value) => { setUrl(value); setSubmitted(undefined); }}
                onSubmitEditing={submit}
                style={{ color: colors.foreground, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: 12 }}
              />
              {!valid && <Text style={{ color: colors.foregroundMuted }}>Enter a GitHub pull request URL or a number for this repository.</Text>}
            </>
          )}
          {stale && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>
            GitHub has a newer comparison. This review stays pinned to {loadedPR?.headSha.slice(0, 8)}.
          </Text>}
          {(updateRevision.isError || updateRevision.data?.kind === "unavailable") && (
            <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>
              {updateRevision.data?.kind === "unavailable" ? updateRevision.data.message : "Cannot open the latest revision."}
            </Text>
          )}
          {(refreshLocal.isError || refreshLocal.data?.kind === "unavailable") && (
            <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>
              Could not refresh the worktree. The previous snapshot is still open.
            </Text>
          )}
          {selectedFile && (
            <View style={{ gap: 6 }}>
              <Text accessibilityRole="header" selectable style={{ color: colors.foreground, fontFamily: "monospace" }}>{selectedFile.path}</Text>
              <Text style={{ color: colors.foregroundMuted }}>
                {selectedFile.previousPath ? `Renamed from ${selectedFile.previousPath} · ` : ""}
                {selectedFile.binary ? "Binary file" : `${selectedFile.status} · +${selectedFile.additions} −${selectedFile.deletions}`}
              </Text>
            </View>
          )}
          {selectedFile && !selectedFile.binary && (
            <>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["Unified", "Split"] as const).map((mode) => (
                  <ReviewButton key={mode} colors={colors} label={mode} selected={diffMode === mode} run={() => setDiffMode(mode)} />
                ))}
              </View>
              <ReviewButton colors={colors} label="Open source at active line" disabled={!activeLines[lineKey]}
                run={() => {
                  const active = activeLines[lineKey];
                  if (active) setSourceLocation({ path: selectedFile.path, ...active, column: 1 });
                }} />
              {patchQuery.isFetching && <Text style={{ color: colors.foregroundMuted }}>Reading diff…</Text>}
              {patchError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{patchError}</Text>}
              {patch !== undefined && (
                <DiffView key={lineKey} colors={colors} patch={patch} mode={diffMode} active={activeLines[lineKey]}
                  onActivate={(position) => setActiveLines((lines) => ({ ...lines, [lineKey]: position }))} />
              )}
            </>
          )}
          {!selectedFile && renderResult()}
          {loadedPR && <Text selectable style={{ color: colors.foregroundMuted }}>Review worktree · {loadedPR.worktree}</Text>}
        </View>
      </ScrollView>}
    </ReviewLayout>
  );
}
