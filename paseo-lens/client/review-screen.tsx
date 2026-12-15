import { type PluginScreenProps, useHosts, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { githubReviewTarget } from "../shared/github-review";
import { openReview, type Review } from "../shared/review";
import { parseTypeHierarchy } from "../shared/type-hierarchy";
import { parseCallHierarchy } from "../shared/call-hierarchy";
import { HierarchyInspector } from "./hierarchy-inspector";
import { navigationTargets, type NavigationTarget } from "../shared/navigation-targets";
import { parseDocumentSymbols, parseWorkspaceSymbols } from "../shared/review-symbols";
import { SymbolsInspector } from "./symbols-inspector";
import { LanguageInfo } from "./language-info";
import { NavigationPanel } from "./navigation-panel";
import { parseDiagnostics, stepDiagnostic, type ReviewDiagnostic } from "../shared/language-diagnostics";
import { parseFoldingRanges, parseSelectionRanges } from "../shared/language-folds";
import { parseCodeLenses, parseInlayHints, parseSemanticTokens } from "../shared/language-annotations";
import { languageCommand, type LanguageMethod } from "../shared/language-rpc";
import { reviewBlame } from "../shared/blame-rpc";
import { BlameView } from "./blame-view";
import { newPublishAttempt, publishAccess, publishReview } from "../shared/publish-rpc";
import type { GitHubPublishInput, GitHubPublishReceipt } from "../shared/github-publish";
import { PublishReview } from "./publish-review";
import { reviewFeedback } from "../shared/feedback-rpc";
import { ReviewActivity, type ActivityTab, type ReviewThread } from "./review-activity";
import { reviewCommit } from "../shared/history-rpc";
import { HistoryPanel } from "./history-panel";
import { reviewSource, type reviewTarget } from "../shared/source-rpc";
import type { SourceLocation } from "../shared/source-text";
import type { z } from "zod";
import { SourceView } from "./source-view";
import { CodeFontSample } from "./code-typography";
import { parseReviewRange, reviewRangeScrollDelta, type ReviewLinePosition } from "../shared/review-range";
import { useReviewRange } from "./use-review-range";
import { readViewed, writeViewed } from "../shared/viewed-rpc";
import { useGitHubViewed } from "./github-viewed";
import { viewedProgress, viewedSettings } from "../shared/viewed";
import { draftSettings, type DraftAnchor, type ReviewDraft } from "../shared/drafts";
import { DraftComposer, DraftList } from "./review-drafts";
import { parsePatch } from "../shared/patch";
import type { ReviewKeyHandlers } from "../shared/keymap";
import { ReviewKeyboardRegion, ReviewShortcutHelp } from "./review-keymap";
import { filePatch } from "../shared/file-patch";
import { DiffView, type DiffMode, type LinePosition } from "./diff-view";
import { diffSyntaxLines, supportsDiffSyntax } from "./diff-syntax";
import { ChangedFiles } from "./changed-files";
import { layoutSettings } from "../shared/layout-settings";
import { ReviewPreferences, reviewTheme } from "./review-preferences";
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

type NavigationState = {
  title: string;
  origin: SourceLocation;
  targets: NavigationTarget[];
  busy?: boolean;
  error?: string;
  details?: ReactNode;
  references?: boolean;
};

type JumpState = {
  target: string;
  path?: string;
  source?: SourceLocation;
  scroll: number;
};

function ReviewSession({ theme: hostTheme, layout, params, host }: PluginScreenProps) {
  const settings = useSettings(layoutSettings);
  const preferences = settings.status === "ready" ? settings.values : undefined;
  const theme = reviewTheme(hostTheme, preferences?.appearance);
  const { colors } = theme;
  const [codeFontFamily, setCodeFontFamily] = useState("monospace");
  const codeTypography = { fontFamily: codeFontFamily, fontSize: theme.fontSize?.code ?? 12 };
  const { workspaceId, target } = params;
  const github = target === "github";
  const online = useHosts().some((entry) => entry.serverId === host.id && entry.status === "online");
  const [diffModeOverride, setDiffMode] = useState<DiffMode>();
  const diffMode = diffModeOverride ?? preferences?.diffMode ?? "Unified";
  const activeEditor = useRef<View>(null);
  const diffScroll = useRef<ScrollView>(null);
  const diffScrollSurface = useRef<View>(null);
  const scrollY = useRef(0);
  const scrollMax = useRef(0);
  const scrollBox = useRef({ y: 0, height: 0 });
  const range = useReviewRange({
    onGestureActive(active) {
      if (Platform.OS !== "web") diffScroll.current?.getNativeScrollRef()?.setNativeProps({ scrollEnabled: !active });
    },
    scrollAtEdge(point) {
      const box = scrollBox.current;
      const delta = reviewRangeScrollDelta(point.y, box.y, box.y + box.height);
      const next = Math.max(0, Math.min(scrollMax.current, scrollY.current + delta));
      if (next === scrollY.current) return false;
      diffScroll.current?.scrollTo({ y: next, animated: false });
      return true;
    },
  });
  const viewedStore = useSettings(viewedSettings);
  const [viewedError, setViewedError] = useState<string>();
  const draftsStore = useSettings(draftSettings);
  const [draftAnchor, setDraftAnchor] = useState<DraftAnchor>();
  const [showPublish, setShowPublish] = useState(false);
  const [publishedIds, setPublishedIds] = useState<Set<string>>(new Set());
  const [openReviewSignal, setOpenReviewSignal] = useState(0);
  const [activityTab, setActivityTab] = useState<ActivityTab>("Threads");
  const [problems, setProblems] = useState<{ origin: SourceLocation; target: string; rows: ReviewDiagnostic[] }>();
  const [problemId, setProblemId] = useState<string>();
  const [showFolds, setShowFolds] = useState(false);
  const [syntaxDepth, setSyntaxDepth] = useState(0);
  const [showAnnotations, setShowAnnotations] = useState(false);
  const [symbolLocation, setSymbolLocation] = useState<SourceLocation>();
  const [navigation, setNavigation] = useState<NavigationState>();
  const [accessFilter, setAccessFilter] = useState<"All" | "Read" | "Write">("All");
  const [previewTarget, setPreviewTarget] = useState<NavigationTarget>();
  const [backStack, setBackStack] = useState<JumpState[]>([]);
  const [forwardStack, setForwardStack] = useState<JumpState[]>([]);
  const navigationRequest = useRef(0);
  const savedScroll = useRef<number | undefined>(undefined);
  const [draftError, setDraftError] = useState<string>();
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);
  const [showBlame, setShowBlame] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historySha, setHistorySha] = useState<string>();
  const [historyPath, setHistoryPath] = useState<string>();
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

  const pinnedTarget: z.infer<typeof reviewTarget> | undefined =
    loadedPR && submitted ? { kind: "github", pullRequest: submitted, head: loadedPR.headSha, base: loadedPR.comparisonBaseSha }
      : loadedLocal ? { kind: "local", snapshot: loadedLocal.snapshot.fingerprint } : undefined;
  const loadFeedback = useRpc(reviewFeedback);
  const activity = useQuery({
    queryKey: ["paseo-lens", "activity", host.id, workspaceId, pinnedTarget],
    queryFn: () => loadFeedback({ workspaceId, target: pinnedTarget! }),
    enabled: online && pinnedTarget?.kind === "github",
    retry: false,
  });

  const getPublishAccess = useRpc(publishAccess);
  const submitReview = useRpc(publishReview);
  const allocateAttempt = useRpc(newPublishAttempt);

  async function readPublishAccess() {
    const result = await getPublishAccess({ workspaceId, target: pinnedTarget! });
    if (result.kind === "unavailable") throw new Error(result.message);
    return result;
  }

  async function publish(submission: GitHubPublishInput) {
    const result = await submitReview({ workspaceId, target: pinnedTarget!, submission });
    if (result.kind === "unavailable") throw new Error(result.message);
    return result;
  }

  async function reviewPublished(receipt: GitHubPublishReceipt) {
    const submitted = new Set(receipt.commentIds);
    setPublishedIds((previous) => new Set([...previous, ...submitted]));
    setShowPublish(false);
    setActivityTab("Reviews");
    setOpenReviewSignal((signal) => signal + 1);
    if (submitted.size) await saveDrafts(drafts.filter((draft) => !submitted.has(draft.id)));
    await activity.refetch();
  }

  function openGitHubThread(thread: ReviewThread) {
    if (!thread.anchor || !loadedPR || thread.outdated) return;
    const anchor = thread.anchor;
    if (anchor.revision !== (anchor.side === "old" ? loadedPR.comparisonBaseSha : loadedPR.headSha)) return;
    setHistorySha(undefined);
    setShowHistory(false);
    setShowBlame(false);
    setSourceLocation(undefined);
    setSelectedPath(thread.path);
    setOpenCodeSignal((signal) => signal + 1);
    range.restore({ side: anchor.side, start: anchor.startLine, end: anchor.endLine });
    setActiveLines((current) => ({
      ...current, [JSON.stringify([loadedPR.headSha, thread.path])]: { side: anchor.side, line: anchor.startLine },
    }));
  }

  const loadCommit = useRpc(reviewCommit);
  const commitQuery = useQuery({
    queryKey: ["paseo-lens", "commit", host.id, workspaceId, pinnedTarget, historySha],
    queryFn: () => loadCommit({ workspaceId, target: pinnedTarget!, sha: historySha! }),
    enabled: !!historySha && !!pinnedTarget && online,
    retry: false,
    staleTime: Infinity,
  });
  const commit = historySha && commitQuery.data?.kind === "commit" ? commitQuery.data : undefined;
  const reviewIdentity = loadedPR ? `${loadedPR.repository.toLowerCase()}#${loadedPR.number}` : "local";
  const draftKey = JSON.stringify([host.id, workspaceId, reviewIdentity]);
  const drafts = draftsStore.status === "ready" ? draftsStore.values.reviews[draftKey] ?? [] : [];
  const changedFiles = historySha ? commit?.files : loadedPR?.files ?? loadedLocal?.snapshot.files;
  const viewedKey = JSON.stringify([host.id, workspaceId, reviewIdentity, historySha ?? "current"]);
  const savedViewed = viewedStore.status === "ready" ? viewedStore.values.reviews[viewedKey] ?? {} : {};
  const fileRevisions = new Map((changedFiles ?? []).map((file) => [
    file.path, "fingerprint" in file ? file.fingerprint : loadedPR?.headSha ?? "",
  ]));
  const { viewed: deviceViewed, updated: deviceUpdated } = viewedProgress(fileRevisions, savedViewed);
  const githubViewedMode = !!loadedPR && !historySha && preferences?.viewedMode === "github";
  const readRemoteViewed = useRpc(readViewed);
  const writeRemoteViewed = useRpc(writeViewed);
  const githubViewed = useGitHubViewed({
    enabled: githubViewedMode && online && !stale,
    scopedKey: viewedKey, headSha: loadedPR?.headSha ?? "",
    async read() {
      const result = await readRemoteViewed({ workspaceId, target: pinnedTarget! });
      if (result.kind === "unavailable") throw new Error(result.message);
      return result;
    },
    async write(change) {
      const result = await writeRemoteViewed({ workspaceId, target: pinnedTarget!, change });
      if (result.kind === "unavailable") throw new Error(result.message);
      return result;
    },
  });
  const viewed = githubViewedMode
    ? new Set([...githubViewed.files].filter(([, status]) => status === "VIEWED").map(([path]) => path))
    : deviceViewed;
  const viewedAgain = githubViewedMode
    ? new Set([...githubViewed.files].filter(([, status]) => status === "DISMISSED").map(([path]) => path))
    : deviceUpdated;
  const viewedPending = githubViewedMode
    ? githubViewed.pending || !githubViewed.accountId || !online || !!stale
    : viewedStore.saving || viewedStore.status !== "ready";

  async function toggleViewed(path: string) {
    if (githubViewedMode) {
      await githubViewed.toggle(path, !viewed.has(path));
      return;
    }
    const signature = fileRevisions.get(path);
    if (!signature || viewedStore.status !== "ready" || viewedStore.saving) return;
    const next = { ...savedViewed };
    if (viewed.has(path)) delete next[path];
    else Object.defineProperty(next, path, { value: signature, enumerable: true, configurable: true, writable: true });
    const saved = await viewedStore.save({ reviews: { ...viewedStore.values.reviews, [viewedKey]: next } }, viewedStore.revision);
    setViewedError(saved ? undefined : "Could not store Viewed for this file on this device.");
  }

  const activePath = historySha ? historyPath : selectedPath;
  const selectedFile = changedFiles?.find((file) => file.path === activePath || (!!file.previousPath && file.previousPath === activePath))
    ?? changedFiles?.[0];

  const loadPatch = useRpc(filePatch);
  const patchQuery = useQuery({
    queryKey: ["paseo-lens", "patch", host.id, workspaceId, submitted, loadedPR?.headSha, loadedPR?.comparisonBaseSha, selectedFile?.path],
    queryFn: () => loadPatch({
      workspaceId, pullRequest: submitted!, head: loadedPR!.headSha, base: loadedPR!.comparisonBaseSha, path: selectedFile!.path,
    }),
    enabled: online && !historySha && !!loadedPR && !!selectedFile && !selectedFile.binary,
    staleTime: Infinity,
    retry: false,
  });
  const localPatch = (commit?.files ?? loadedLocal?.snapshot.files)?.find((file) => file.path === selectedFile?.path)?.patch;
  const patch = localPatch ?? (patchQuery.data?.kind === "patch" ? patchQuery.data.text : undefined);
  const patchError = patchQuery.data?.kind === "unavailable" ? patchQuery.data.message
    : patchQuery.isError ? "The workspace host could not read the diff." : undefined;
  const loadSource = useRpc(reviewSource);
  const diffPath = selectedFile?.path;
  const oldDiffPath = selectedFile?.previousPath ?? diffPath;
  const diffSyntax = useQuery({
    queryKey: ["paseo-lens", "diff-syntax", host.id, workspaceId, pinnedTarget, historySha, diffPath, oldDiffPath],
    queryFn: async () => {
      async function read(side: LinePosition["side"], path: string | undefined) {
        if (!path || !supportsDiffSyntax(path)) return;
        const source = await loadSource({
          workspaceId, target: pinnedTarget!, commit: historySha,
          location: { path: diffPath!, side, line: 1, column: 1 },
        });
        if (source.kind === "text") return diffSyntaxLines(path, source.text);
      }
      const [before, after] = await Promise.allSettled([read("old", oldDiffPath), read("new", diffPath)]);
      return {
        old: before.status === "fulfilled" ? before.value : undefined,
        new: after.status === "fulfilled" ? after.value : undefined,
      };
    },
    enabled: online && !!pinnedTarget && !!patch && !sourceLocation &&
      !!diffPath && (supportsDiffSyntax(diffPath) || !!oldDiffPath && supportsDiffSyntax(oldDiffPath)),
    staleTime: Infinity,
    gcTime: 0,
  });
  const sourceQuery = useQuery({
    queryKey: ["paseo-lens", "source", host.id, workspaceId, pinnedTarget, historySha, sourceLocation],
    queryFn: () => loadSource({ workspaceId, target: pinnedTarget!, location: sourceLocation!, commit: historySha }),
    enabled: !!pinnedTarget && !!sourceLocation && online,
    staleTime: Infinity,
    retry: false,
  });
  const lineKey = JSON.stringify([historySha ?? loadedPR?.headSha ?? loadedLocal?.snapshot.head, selectedFile?.path]);

  const blamePath = sourceLocation?.path ?? selectedFile?.path;
  const blameSide = sourceLocation?.side ?? activeLines[lineKey]?.side ?? "new";
  const loadBlame = useRpc(reviewBlame);
  const blameQuery = useQuery({
    queryKey: ["paseo-lens", "blame", host.id, workspaceId, pinnedTarget, historySha, blamePath, blameSide],
    queryFn: () => loadBlame({ workspaceId, target: pinnedTarget!, commit: historySha, path: blamePath!, side: blameSide }),
    enabled: showBlame && !!blamePath && !!pinnedTarget && online,
    retry: false,
  });

  const loadLanguage = useRpc(languageCommand);
  const languageLocation: SourceLocation | undefined = symbolLocation ?? sourceLocation ?? (selectedFile
    ? { path: selectedFile.path, ...(activeLines[lineKey] ?? { side: "new" as const, line: 1 }), column: 1 }
    : undefined);
  const annotations = useQuery({
    queryKey: ["paseo-lens", "annotations", host.id, workspaceId, pinnedTarget, historySha, sourceLocation?.path, sourceLocation?.side],
    queryFn: async () => {
      const source = sourceQuery.data;
      if (!source || source.kind !== "text") return;
      const lines = source.text.replace(/\n$/, "").split("\n");
      const range = { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: lines.at(-1)?.length ?? 0 } };
      const input = { workspaceId, target: pinnedTarget!, location: sourceLocation!, commit: historySha };
      const [tokens, hints, lenses] = await Promise.all([
        loadLanguage({ ...input, method: "semanticTokens" }),
        loadLanguage({ ...input, method: "inlayHints", range }),
        loadLanguage({ ...input, method: "codeLenses" }),
      ]);
      return {
        tokens: tokens.status === "ready" ? parseSemanticTokens(tokens.value, tokens.tokenLegend, lines) : [],
        hints: hints.status === "ready" ? parseInlayHints(hints.value, lines) : [],
        lenses: lenses.status === "ready" ? parseCodeLenses(lenses.value, lines) : [],
      };
    },
    enabled: showAnnotations && online && !!pinnedTarget && !!sourceLocation && sourceQuery.data?.kind === "text",
    retry: false,
    staleTime: Infinity,
  });
  const sourceLines = sourceQuery.data?.kind === "text" ? sourceQuery.data.text.replace(/\n$/, "").split("\n") : [];
  const folds = useQuery({
    queryKey: ["paseo-lens", "folds", host.id, workspaceId, pinnedTarget, historySha, sourceLocation?.path, sourceLocation?.side],
    queryFn: async () => {
      const result = await loadLanguage({ workspaceId, target: pinnedTarget!, location: sourceLocation!, method: "foldingRanges", commit: historySha });
      if (result.status !== "ready") throw new Error(result.message);
      return parseFoldingRanges(result.value, sourceLines.length);
    },
    enabled: showFolds && online && !!sourceLocation && !!pinnedTarget && !!sourceLines.length,
    retry: false,
    staleTime: Infinity,
  });
  const syntax = useMutation({
    mutationFn: async (location: SourceLocation) => {
      const response = await loadLanguage({ workspaceId, target: pinnedTarget!, location, method: "selectionRanges", commit: historySha });
      if (response.status !== "ready") throw new Error(response.message);
      return { location, ranges: parseSelectionRanges(response.value, { line: location.line - 1, character: location.column - 1 }, sourceLines) };
    },
    onSuccess: () => setSyntaxDepth(0),
  });
  const sameSyntaxPosition = syntax.data && JSON.stringify(syntax.data.location) === JSON.stringify(sourceLocation);
  const chosenSyntax = sameSyntaxPosition ? syntax.data?.ranges[syntaxDepth] : undefined;
  function expandSyntax(location: SourceLocation) {
    if (sameSyntaxPosition && syntax.data?.ranges.length) setSyntaxDepth(Math.min(syntaxDepth + 1, syntax.data.ranges.length - 1));
    else syntax.mutate(location);
  }

  const targetKey = JSON.stringify([pinnedTarget, historySha]);
  const previewSource = useQuery({
    queryKey: ["paseo-lens", "preview", host.id, workspaceId, targetKey, navigation?.origin.side, previewTarget],
    queryFn: () => loadSource({ workspaceId, target: pinnedTarget!, commit: historySha,
      location: { path: previewTarget!.path, side: navigation!.origin.side, line: previewTarget!.line, column: previewTarget!.column } }),
    enabled: online && !!pinnedTarget && !!previewTarget && !!navigation,
    retry: false,
  });

  async function openCodeResults(method: LanguageMethod, title: string, origin = languageLocation) {
    if (!pinnedTarget || !origin) return;
    const requestId = ++navigationRequest.current;
    setPreviewTarget(undefined);
    const references = method === "references";
    setAccessFilter("All");
    setNavigation({ title, origin, targets: [], busy: true, references });
    setOpenReviewSignal((signal) => signal + 1);
    try {
      const result = await loadLanguage({ workspaceId, target: pinnedTarget, location: origin, commit: historySha, method });
      if (navigationRequest.current !== requestId) return;
      if (result.status !== "ready") {
        setNavigation({ title, origin, targets: [], error: result.message });
      } else {
        const analysis = result.value && typeof result.value === "object" && !Array.isArray(result.value) && "results" in result.value
          ? result.value : undefined;
        const targets = navigationTargets(analysis?.results ?? result.value);
        if (references && result.features.includes("highlights")) {
          const highlights = await loadLanguage({ workspaceId, target: pinnedTarget, location: origin, commit: historySha, method: "highlights" });
          if (navigationRequest.current !== requestId) return;
          if (highlights.status === "ready" && Array.isArray(highlights.value)) {
            for (const highlight of highlights.value) {
              if (!highlight || typeof highlight !== "object" || Array.isArray(highlight) || (highlight.kind !== 2 && highlight.kind !== 3)) continue;
              const location = navigationTargets({ uri: origin.path, range: highlight.range })[0];
              const target = targets.find((item) => item.path === origin.path && item.line === location?.line && item.column === location.column);
              if (target) target.access = highlight.kind === 2 ? "Read" : "Write";
            }
          }
        }
        setNavigation({
          title, origin, targets, references,
          details: typeof analysis?.limitation === "string" ? <Text style={{ color: colors.foregroundMuted }}>{analysis.limitation}</Text> : undefined,
        });
      }
    } catch {
      if (navigationRequest.current === requestId) setNavigation({ title, origin, targets: [], error: "The workspace host could not complete language analysis." });
    }
  }

  function openSymbolMenu(location: SourceLocation) {
    navigationRequest.current++;
    setSymbolLocation(location);
    setPreviewTarget(undefined);
    setNavigation({
      title: "Symbol actions", origin: location, targets: [],
      details: <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        {([["declaration", "Declaration"], ["definition", "Definition"], ["implementation", "Implementation"], ["typeDefinition", "Type definition"], ["references", "References"], ["relatedTests", "Related tests"], ["testSubject", "Test subject"], ["valueToHere", "Value flow to here"], ["valueFromHere", "Value flow from here"]] as const)
          .map(([method, title]) => <ReviewButton key={method} colors={colors} label={title}
            run={() => void openCodeResults(method, title, location)} />)}
        <ReviewButton colors={colors} label="Problems" run={() => void openProblems(location)} />
        <ReviewButton colors={colors} label="Symbols" run={() => openSymbols(location)} />
        <ReviewButton colors={colors} label="Quick Info" run={() => void openQuickInfo(location)} />
        <ReviewButton colors={colors} label="Type and method hierarchy" run={() => openTypeHierarchy(location)} />
        <ReviewButton colors={colors} label="Call hierarchy" run={() => openCallHierarchy(location)} />
      </View>,
    });
    setOpenReviewSignal((signal) => signal + 1);
  }

  function previewInspectorTarget(target: NavigationTarget) {
    setNavigation((current) => current ? { ...current, targets: [target] } : current);
    setPreviewTarget(target);
  }

  function openCallHierarchy(origin: SourceLocation) {
    if (!pinnedTarget) return;
    const target = pinnedTarget;
    const key = ["paseo-lens", "call-hierarchy", host.id, workspaceId, targetKey, origin];
    navigationRequest.current++;
    setPreviewTarget(undefined);
    setNavigation({
      title: "Call hierarchy", origin, targets: [],
      details: <HierarchyInspector key={JSON.stringify(key)} colors={colors} queryKey={key}
        relations={[{ id: "incoming", label: "Callers" }, { id: "outgoing", label: "Callees" }]}
        root={async () => {
          const result = await loadLanguage({ workspaceId, target, location: origin, commit: historySha, method: "prepareCallHierarchy" });
          if (result.status !== "ready") throw new Error(result.message);
          return parseCallHierarchy(result.value, "root");
        }}
        load={async (row, relation, ancestors) => {
          const incoming = relation === "incoming";
          const result = await loadLanguage({
            workspaceId, target, location: origin, commit: historySha,
            method: incoming ? "incomingCalls" : "outgoingCalls", itemId: row.id,
          });
          if (result.status !== "ready") throw new Error(result.message);
          return parseCallHierarchy(result.value, incoming ? "incoming" : "outgoing", row.path, ancestors);
        }}
        preview={previewInspectorTarget} />,
    });
    setOpenReviewSignal((signal) => signal + 1);
  }

  function openTypeHierarchy(origin: SourceLocation) {
    if (!pinnedTarget) return;
    const target = pinnedTarget;
    const key = ["paseo-lens", "type-hierarchy", host.id, workspaceId, targetKey, origin];
    navigationRequest.current++;
    setPreviewTarget(undefined);
    setNavigation({
      title: "Type and method hierarchy", origin, targets: [],
      details: <>
        <HierarchyInspector key={JSON.stringify(key)} colors={colors} queryKey={key}
          relations={[{ id: "supertypes", label: "Supertypes" }, { id: "subtypes", label: "Subtypes" }]}
          root={async () => {
            const result = await loadLanguage({ workspaceId, target, location: origin, commit: historySha, method: "prepareTypeHierarchy" });
            if (result.status !== "ready") throw new Error(result.message);
            return parseTypeHierarchy(result.value, "root");
          }}
          load={async (row, relation, ancestors) => {
            const method = relation === "supertypes" ? "supertypes" : "subtypes";
            const result = await loadLanguage({ workspaceId, target, location: origin, commit: historySha, method, itemId: row.id });
            if (result.status !== "ready") throw new Error(result.message);
            return parseTypeHierarchy(result.value, method, ancestors);
          }}
          preview={previewInspectorTarget} />
        <Text style={{ color: colors.foregroundMuted }}>
          Method overrides and implemented interfaces appear only when the provider reports those relationships.
        </Text>
      </>,
    });
    setOpenReviewSignal((signal) => signal + 1);
  }

  async function openQuickInfo(origin: SourceLocation) {
    if (!pinnedTarget) return;
    const request = ++navigationRequest.current;
    setPreviewTarget(undefined);
    const title = "Quick Info";
    setNavigation({ title, origin, targets: [], busy: true });
    setOpenReviewSignal((signal) => signal + 1);
    const input = { workspaceId, target: pinnedTarget, location: origin, commit: historySha };
    const [hover, signature] = await Promise.allSettled([
      loadLanguage({ ...input, method: "hover" }),
      loadLanguage({ ...input, method: "signatureHelp" }),
    ]);
    if (request !== navigationRequest.current) return;
    const hoverResult = hover.status === "fulfilled" ? hover.value : undefined;
    const signatureResult = signature.status === "fulfilled" ? signature.value : undefined;
    if (hoverResult?.status === "ready" || signatureResult?.status === "ready") {
      setNavigation({ title, origin, targets: [], details: <LanguageInfo colors={colors}
        hover={hoverResult?.status === "ready" ? hoverResult.value : undefined}
        signature={signatureResult?.status === "ready" ? signatureResult.value : undefined} /> });
    } else setNavigation({ title, origin, targets: [], error: "The provider has no Quick Info for this position." });
  }

  function openSymbols(origin: SourceLocation) {
    if (!pinnedTarget) return;
    const input = { workspaceId, target: pinnedTarget, location: origin, commit: historySha };
    const key = ["paseo-lens", "symbols", host.id, workspaceId, targetKey, origin];
    navigationRequest.current++;
    setPreviewTarget(undefined);
    setNavigation({ title: "Symbols", origin, targets: [], details:
      <SymbolsInspector key={JSON.stringify(key)} colors={colors} keyPrefix={key} preview={previewInspectorTarget}
        outline={async () => {
          const result = await loadLanguage({ ...input, method: "documentSymbols" });
          if (result.status !== "ready") throw new Error(result.message);
          return parseDocumentSymbols(result.value, origin.path);
        }}
        search={async (query) => {
          const result = await loadLanguage({ ...input, method: "workspaceSymbols", query });
          if (result.status !== "ready") throw new Error(result.message);
          return parseWorkspaceSymbols(result.value);
        }} /> });
    setOpenReviewSignal((signal) => signal + 1);
  }

  async function openProblems(origin: SourceLocation) {
    if (!pinnedTarget) return;
    const request = ++navigationRequest.current;
    const title = "Problems";
    setPreviewTarget(undefined);
    setNavigation({ title, origin, targets: [], busy: true });
    setOpenReviewSignal((signal) => signal + 1);
    try {
      const result = await loadLanguage({ workspaceId, target: pinnedTarget, location: origin, commit: historySha, method: "diagnostics" });
      if (request !== navigationRequest.current) return;
      const rows = result.status === "ready" ? parseDiagnostics(origin.path, result.value) : [];
      setProblems({ origin, target: targetKey, rows });
      setProblemId(undefined);
      setNavigation({
        title, origin, targets: rows.map(diagnosticTarget),
        error: result.status === "ready" ? undefined : result.message,
        details: rows.length ? undefined : <ReviewButton colors={colors} label="Refresh Problems" run={() => void openProblems(origin)} />,
      });
    } catch {
      if (request === navigationRequest.current) setNavigation({ title, origin, targets: [], error: "Could not read diagnostics from the host." });
    }
  }

  function diagnosticTarget(item: ReviewDiagnostic): NavigationTarget {
    return {
      path: item.path, line: item.range.start.line + 1, column: item.range.start.character + 1,
      label: item.severity, preview: item.message,
    };
  }

  function moveProblem(direction: "next" | "previous") {
    if (!problems || problems.target !== targetKey) return;
    const item = stepDiagnostic(problems.rows, problemId, direction);
    if (item) {
      setProblemId(item.id);
      openNavigationTarget(diagnosticTarget(item));
    }
  }

  function selectSymbol(location: SourceLocation, menu: boolean) {
    setSymbolLocation(location);
    if (menu) openSymbolMenu(location);
    else void openCodeResults("references", "References", location);
  }

  function occurrenceColumns(path: string | undefined, side?: LinePosition["side"]) {
    if (!navigation?.references || (side && side !== navigation.origin.side)) return;
    const columns = new Map<number, Set<number>>();
    for (const target of navigation.targets) {
      if (target.path !== path) continue;
      const line = columns.get(target.line) ?? new Set<number>();
      line.add(target.column);
      columns.set(target.line, line);
    }
    return columns;
  }

  function jumpState(): JumpState {
    return { target: targetKey, path: selectedFile?.path, source: sourceLocation, scroll: scrollY.current };
  }

  function openNavigationTarget(target: NavigationTarget) {
    if (!navigation) return;
    setBackStack((previous) => [...previous.slice(-24), jumpState()]);
    setForwardStack([]);
    setSymbolLocation(undefined);
    setSourceLocation({ path: target.path, side: navigation.origin.side, line: target.line, column: target.column });
    setShowHistory(false);
    setShowBlame(false);
    setOpenCodeSignal((signal) => signal + 1);
  }

  function restoreLocation(direction: "back" | "forward") {
    const stack = direction === "back" ? backStack : forwardStack;
    const entry = stack.at(-1);
    if (!entry || entry.target !== targetKey) return;
    if (direction === "back") {
      setBackStack(stack.slice(0, -1));
      setForwardStack((previous) => [...previous, jumpState()]);
    } else {
      setForwardStack(stack.slice(0, -1));
      setBackStack((previous) => [...previous, jumpState()]);
    }
    if (historySha) setHistoryPath(entry.path);
    else setSelectedPath(entry.path);
    savedScroll.current = entry.scroll;
    setSymbolLocation(undefined);
    setSourceLocation(entry.source);
  }

  function closeNavigation() {
    navigationRequest.current++;
    setPreviewTarget(undefined);
    setNavigation(undefined);
  }

  const languageStatus = useMutation({
    mutationFn: (location: SourceLocation) => loadLanguage({ workspaceId, target: pinnedTarget!, location, commit: historySha }),
  });

  function selectFile(path: string) {
    setSymbolLocation(undefined);
    setSourceLocation(undefined);
    setDraftAnchor(undefined);
    range.clear();
    if (historySha) setHistoryPath(path);
    else setSelectedPath(path);
    setChangedPaths((current) => new Set([...current].filter((changed) => changed !== path)));
    setOpenCodeSignal((signal) => signal + 1);
  }

  function selectCommit(sha: string | undefined) {
    closeNavigation();
    setSymbolLocation(undefined);
    setShowBlame(false);
    setDraftAnchor(undefined);
    range.clear();
    setHistorySha(sha);
    setSourceLocation(undefined);
    if (sha) setHistoryPath(selectedFile?.path);
    setShowHistory(false);
  }

  function openSelectedSource() {
    if (!selectedFile) return;
    const position = activeLines[lineKey] ?? { side: selectedFile.status === "removed" || selectedFile.status === "deleted" ? "old" : "new", line: 1 };
    setShowHistory(false);
    setShowBlame(false);
    setSourceLocation({ path: selectedFile.path, ...position, column: 1 });
  }

  function selectEditorLine(position: LinePosition) {
    setActiveLines((lines) => ({ ...lines, [lineKey]: position }));
  }

  function moveDiffLine(direction: number, byHunk: boolean) {
    if (!patch) return;
    const active = activeLines[lineKey];
    const hunks = parsePatch(patch);
    const positions: LinePosition[] = hunks.flatMap((hunk) => {
      const positions = hunk.lines.map((line): LinePosition =>
        line.newLine === undefined ? { side: "old", line: line.oldLine! } : { side: "new", line: line.newLine });
      if (!byHunk) return positions;
      const firstChange = hunk.lines.findIndex((line) => line.kind !== "context");
      return positions.slice(Math.max(0, firstChange), Math.max(0, firstChange) + 1);
    });
    const activeIndex = positions.findIndex((position) => position.side === active?.side && position.line === active.line);
    const index = Math.max(0, Math.min(positions.length - 1, activeIndex + direction));
    if (positions[index]) selectEditorLine(positions[index]);
  }

  function moveFile(direction: number) {
    if (!changedFiles) return;
    const index = changedFiles.findIndex((file) => file.path === selectedFile?.path);
    const file = changedFiles[index + direction];
    if (file) selectFile(file.path);
  }

  function currentRevision(side: LinePosition["side"]) {
    if (commit) return side === "old" ? commit.commit.parent : commit.commit.sha;
    if (loadedPR) return side === "old" ? loadedPR.comparisonBaseSha : loadedPR.headSha;
    return side === "old" ? loadedLocal?.snapshot.head : loadedLocal?.snapshot.fingerprint;
  }

  function selectable(position: ReviewLinePosition) {
    if (draftAnchor?.source && sourceQuery.data?.kind === "text" && draftAnchor.side === position.side) {
      return position.line <= sourceQuery.data.text.replace(/\n$/, "").split("\n").length;
    }
    return !!patch && parsePatch(patch).some((hunk) => hunk.lines.some((line) =>
      (position.side === "old" ? line.oldLine : line.newLine) === position.line));
  }

  function composeDraft(location: SourceLocation | undefined = sourceLocation) {
    const selectedRange = !location ? range.range : undefined;
    const selected = selectedRange ? { side: selectedRange.side, line: selectedRange.start } : activeLines[lineKey];
    const current = location ?? (selectedFile && selected ? { path: selectedFile.path, ...selected, column: 1 } : undefined);
    if (!current) return;
    const revision = currentRevision(current.side);
    if (!revision) return;
    setDraftError(undefined);
    setDraftAnchor({
      path: current.path, revision, side: current.side, startLine: current.line, endLine: selectedRange?.end ?? current.line,
      localOnly: !loadedPR || !!location || !!historySha, source: !!location, head: loadedPR?.headSha,
    });
  }

  async function saveDraft(body: string, start: string, end: string) {
    if (!draftAnchor || draftsStore.status !== "ready") return false;
    const normalized = parseReviewRange(draftAnchor.side, start, end, selectable);
    if (!normalized) return false;
    const draft = { ...draftAnchor, startLine: normalized.start, endLine: normalized.end, id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, body };
    const saved = await saveDrafts([...drafts, draft]);
    if (saved) setDraftAnchor(undefined);
    return saved;
  }

  async function saveDrafts(next: ReviewDraft[]) {
    if (draftsStore.status !== "ready") return false;
    const saved = await draftsStore.save({
      reviews: { ...draftsStore.values.reviews, [draftKey]: next },
    }, draftsStore.revision);
    if (!saved) setDraftError("Could not update local drafts. Reload and try again.");
    return saved;
  }

  function openDraft(draft: ReviewDraft) {
    if (draft.revision !== currentRevision(draft.side)) {
      setDraftError("This draft belongs to another review revision. Its text is still available.");
      return;
    }
    selectFile(draft.path);
    range.restore({ side: draft.side, start: draft.startLine, end: draft.endLine });
    if (draft.source) setSourceLocation({ path: draft.path, side: draft.side, line: draft.startLine, column: 1 });
    const key = JSON.stringify([historySha ?? loadedPR?.headSha ?? loadedLocal?.snapshot.head, draft.path]);
    setActiveLines((current) => ({ ...current, [key]: { side: draft.side, line: draft.startLine } }));
    setShowHistory(false);
    setShowBlame(false);
    setDraftError(undefined);
  }

  const keyHandlers: ReviewKeyHandlers = {
    ...(patch && {
      nextLine: () => moveDiffLine(1, false), previousLine: () => moveDiffLine(-1, false),
      nextHunk: () => moveDiffLine(1, true), previousHunk: () => moveDiffLine(-1, true),
    }),
    nextFile: () => moveFile(1), previousFile: () => moveFile(-1),
    ...(selectedFile && !selectedFile.binary && { openSource: openSelectedSource }),
    ...(activeLines[lineKey] && {
      addComment: () => composeDraft(undefined),
      startRange: () => range.select(activeLines[lineKey]),
      extendRangeDown: () => extendRange(1),
      extendRangeUp: () => extendRange(-1),
    }),
    ...(selectedFile && { toggleViewed: () => toggleViewed(selectedFile.path) }),
    ...(backStack.at(-1)?.target === targetKey && { navigateBack: () => restoreLocation("back") }),
    ...(forwardStack.at(-1)?.target === targetKey && { navigateForward: () => restoreLocation("forward") }),
    ...(languageLocation && {
      quickInfo: () => openQuickInfo(languageLocation),
      references: () => openCodeResults("references", "References"),
      definition: () => openCodeResults("definition", "Definition"),
      implementation: () => openCodeResults("implementation", "Implementation"),
      typeDefinition: () => openCodeResults("typeDefinition", "Type definition"),
    }),
    ...(sourceLocation && {
      expandSyntax: () => expandSyntax(sourceLocation),
      toggleFolding: () => setShowFolds((visible) => !visible),
    }),
    shortcuts: () => setShowShortcutHelp(true),
  };

  function extendRange(direction: number) {
    const active = activeLines[lineKey];
    if (!active) return;
    const next = { side: active.side, line: active.line + direction };
    if (!selectable(next)) return;
    if (!range.range) range.select(active);
    range.extend(next);
    selectEditorLine(next);
  }

  function clearPullRequest() {
    closeNavigation();
    setSymbolLocation(undefined);
    updateRevision.reset();
    setShowPublish(false);
    setDraftAnchor(undefined);
    range.clear();
    setHistorySha(undefined);
    setShowHistory(false);
    setUrl("");
    setSubmitted(undefined);
    setSelectedPath(undefined);
    setSourceLocation(undefined);
  }

  const draftsForPublish = !loadedPR ? [] : drafts
    .filter((draft) => !draft.localOnly && draft.head === loadedPR.headSha && !publishedIds.has(draft.id)
      && draft.revision === (draft.side === "old" ? loadedPR.comparisonBaseSha : loadedPR.headSha))
    .map(({ id, path, side, startLine, endLine, body }) => ({
      id, path, side, startLine, endLine, body, revision: loadedPR.headSha,
    }));
  const publishAvailable = !!loadedPR && !historySha && !stale && loadedPR.state === "OPEN";

  return <>
    <CodeFontSample onFontFamily={setCodeFontFamily} />
    <ReviewLayout
      theme={theme} hostCompact={layout.compact} title={title} subtitle={subtitle} number={loadedPR?.number.toString()}
      primary={publishAvailable
        ? { label: "Publish to PR", run: () => setShowPublish(true), disabled: !online }
        : {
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
      preferences={<ReviewPreferences colors={colors} settings={settings}
        github={githubViewedMode && githubViewed.account ? <Text style={{ color: colors.foregroundMuted }}>
          Sharing Viewed with GitHub as {githubViewed.account}.
        </Text> : undefined}
        shortcuts={<ReviewButton colors={colors} label="Show review shortcuts" run={() => setShowShortcutHelp(true)} />} />}
      openCodeSignal={openCodeSignal} openReviewSignal={openReviewSignal}
      files={changedFiles
        ? <ChangedFiles files={changedFiles} colors={colors} selected={selectedFile?.path} updated={new Set([...changedPaths, ...viewedAgain])} onSelect={selectFile}
            viewed={viewed} viewedPending={viewedPending} onViewed={(path) => void toggleViewed(path)} />
        : <Text style={{ color: colors.foregroundMuted, padding: 12 }}>Changed files will appear here when available.</Text>}
      review={navigation ? <NavigationPanel colors={colors}
        label={navigation.title} targets={navigation.targets.filter((target) => !navigation.references || accessFilter === "All" || accessFilter === target.access)} busy={!!navigation.busy || previewSource.isFetching}
        error={navigation.error} preview={previewSource.data} selected={previewTarget}
        onClose={closeNavigation} onPreview={setPreviewTarget} onOpen={openNavigationTarget}>
          {navigation.details}
          {navigation.title === "Problems" && problems?.rows.length ? <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            <ReviewButton colors={colors} label="Previous problem" run={() => moveProblem("previous")} />
            <ReviewButton colors={colors} label="Next problem" run={() => moveProblem("next")} />
          </View> : null}
          {navigation.references && navigation.targets.some((target) => target.access) && (
            <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>
              {(["All", "Read", "Write"] as const).map((filter) => (
                <ReviewButton key={filter} colors={colors} label={filter} selected={accessFilter === filter} run={() => setAccessFilter(filter)} />
              ))}
            </View>
          )}
        </NavigationPanel> : loadedPR
        ? <ReviewActivity colors={colors} busy={activity.isFetching} tab={activityTab} onTab={setActivityTab} onOpen={openGitHubThread}
            feedback={activity.data?.kind === "feedback" ? activity.data : undefined}
            error={activity.data?.kind === "unavailable" ? activity.data.message : activity.isError ? "Could not contact GitHub." : undefined}
            refresh={() => void activity.refetch()}
            drafts={<DraftList drafts={drafts} colors={colors} pending={draftsStore.saving} embedded
              open={openDraft} remove={(draft) => void saveDrafts(drafts.filter((item) => item.id !== draft.id))} />} />
        : <DraftList drafts={drafts} colors={colors} pending={draftsStore.saving}
            open={openDraft} remove={(draft) => void saveDrafts(drafts.filter((item) => item.id !== draft.id))} />}
    >
      {pinnedTarget && <View style={{ flexDirection: "row", gap: 6, padding: 6, flexWrap: "wrap", borderBottomWidth: 1, borderColor: colors.border }}>
        <ReviewButton colors={colors} label="Diff" selected={!showHistory && !showBlame && !sourceLocation}
          run={() => { setShowHistory(false); setShowBlame(false); setSourceLocation(undefined); }} />
        <ReviewButton colors={colors} label="Source" disabled={!selectedFile || selectedFile.binary}
          selected={!!sourceLocation && !showBlame && !showHistory}
          run={openSelectedSource} />
        <ReviewButton colors={colors} label="Blame" selected={showBlame && !showHistory} disabled={!blamePath}
          run={() => { setShowHistory(false); setShowBlame(!showBlame); }} />
        <ReviewButton colors={colors} label="History" selected={showHistory} run={() => setShowHistory(!showHistory)} />
        {backStack.at(-1)?.target === targetKey && <ReviewButton colors={colors} label="Back to previous code location" icon="ArrowLeft" iconOnly run={() => restoreLocation("back")} />}
        {forwardStack.at(-1)?.target === targetKey && <ReviewButton colors={colors} label="Forward to next code location" icon="ArrowRight" iconOnly run={() => restoreLocation("forward")} />}
        {languageLocation && <ReviewButton colors={colors} label="Symbol actions"
          disabled={!online} run={() => openSymbolMenu(languageLocation)} />}
        {languageLocation && <ReviewButton colors={colors} label="Language status"
          disabled={!online || languageStatus.isPending} run={() => languageStatus.mutate(languageLocation)} />}
        {historySha && <ReviewButton colors={colors} label="Current" run={() => selectCommit(undefined)} />}
        {commit && <Text style={{ color: colors.foregroundMuted, alignSelf: "center" }}>
          {commit.commit.parent?.slice(0, 8) ?? "Empty tree"} → {commit.commit.sha.slice(0, 8)}
        </Text>}
      </View>}
      {languageStatus.isPending && <Text style={{ color: colors.foregroundMuted, padding: 6 }}>Indexing pinned source…</Text>}
      {languageStatus.data && <Text style={{ color: colors.foregroundMuted, padding: 6 }}>
        {languageStatus.data.status === "ready" ? "Language server ready." : languageStatus.data.message}
      </Text>}
      {showPublish && publishAvailable && loadedPR && (
        <PublishReview colors={colors} destination={loadedPR.url} review={loadedPR} drafts={draftsForPublish}
          newRequestId={async () => (await allocateAttempt({})).id}
          getAccess={readPublishAccess} publish={publish} onPublished={(receipt) => void reviewPublished(receipt)}
          onClose={() => setShowPublish(false)} />
      )}
      {githubViewedMode && (githubViewed.pending || githubViewed.error || stale) && (
        <Text accessibilityRole={githubViewed.error || stale ? "alert" : undefined} style={{ color: colors.statusWarning, padding: 6 }}>
          {stale ? "Refresh the pull request before syncing Viewed." : githubViewed.pending ? "Updating Viewed on GitHub…" : githubViewed.error instanceof Error ? githubViewed.error.message : githubViewed.error}
        </Text>
      )}
      {viewedError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning, padding: 6 }}>{viewedError}</Text>}
      {draftError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning, padding: 6 }}>{draftError}</Text>}
      {draftAnchor && <DraftComposer colors={colors} anchor={draftAnchor} saving={draftsStore.saving}
        onSave={saveDraft} cancel={() => setDraftAnchor(undefined)} />}
      {showShortcutHelp ? <ReviewShortcutHelp colors={colors} handlers={keyHandlers} onClose={() => setShowShortcutHelp(false)} />
      : showHistory && pinnedTarget ? (
        <HistoryPanel workspaceId={workspaceId} hostId={host.id} target={pinnedTarget} path={selectedFile?.path}
          commit={historySha} colors={colors} select={selectCommit} />
      ) : showBlame && online ? (
        <ScrollView contentContainerStyle={{ padding: 10 }}>
          {blameQuery.data?.kind === "blame" ? <BlameView result={blameQuery.data} colors={colors} selectCommit={selectCommit} />
            : <Text style={{ color: colors.foregroundMuted }}>
                {blameQuery.isFetching ? "Reading blame…" : blameQuery.data?.kind === "unavailable" ? blameQuery.data.message : "Blame is unavailable."}
              </Text>}
        </ScrollView>
      ) : sourceLocation && online ? (
        <ReviewKeyboardRegion colors={colors} focusRef={activeEditor} handlers={keyHandlers} enabled={!!preferences?.vim && !draftAnchor}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ padding: 8, gap: 6, flexDirection: "row", alignItems: "center", flexWrap: "wrap", borderBottomWidth: 1, borderColor: colors.border }}>
            {sourceQuery.data?.kind === "text" && !draftAnchor &&
              <ReviewButton colors={colors} label="Add comment" run={() => composeDraft()} />}
            <ReviewButton colors={colors} label="Problems" run={() => void openProblems(sourceLocation)} />
            <ReviewButton colors={colors} label="Code folding" selected={showFolds} run={() => setShowFolds(!showFolds)} />
            <ReviewButton colors={colors} label="Expand syntax selection" disabled={syntax.isPending} run={() => expandSyntax(sourceLocation)} />
            <ReviewButton colors={colors} label="Language annotations" selected={showAnnotations} run={() => setShowAnnotations(!showAnnotations)} />
            <ReviewButton colors={colors} label="Outline" run={() => openSymbols(sourceLocation)} />
            <ReviewButton colors={colors} label="Back to diff" run={() => setSourceLocation(undefined)} />
            <Text style={{ color: colors.foreground, flexShrink: 1 }}>
              {sourceQuery.data?.kind === "text" ? sourceQuery.data.path : sourceLocation.path}
              {` · ${sourceLocation.side === "old" ? "Base" : "Target"} · ${sourceLocation.line}:${sourceLocation.column}`}
            </Text>
          </View>
          {showFolds && folds.error && <Text style={{ color: colors.statusWarning, padding: 6 }}>{folds.error.message}</Text>}
          {syntax.error && <Text style={{ color: colors.statusWarning, padding: 6 }}>{syntax.error.message}</Text>}
          {sourceQuery.data?.kind === "text" ? <SourceView {...sourceQuery.data} colors={colors} codeTypography={codeTypography} annotations={showAnnotations ? annotations.data : undefined}
                key={JSON.stringify([sourceQuery.data.path, sourceQuery.data.revision])}
                folds={showFolds ? folds.data : undefined} selection={chosenSyntax}
                diagnostics={problems?.target === targetKey && problems.origin.path === sourceLocation.path && problems.origin.side === sourceLocation.side ? problems.rows : undefined}
                occurrences={occurrenceColumns(sourceQuery.data.path, sourceLocation.side)}
                onSymbol={(line, column, menu) => selectSymbol({ ...sourceLocation, line, column }, menu)}
                onSelectLine={(line) => setSourceLocation({ ...sourceLocation, line, column: 1 })} />
            : <Text accessibilityRole={sourceQuery.isFetching ? undefined : "alert"} style={{ color: colors.foregroundMuted, padding: 12 }}>
              {sourceQuery.isFetching ? "Reading source…" : sourceQuery.data?.kind === "unavailable" ? sourceQuery.data.message : "Source is unavailable."}
            </Text>}
        </View>
        </ReviewKeyboardRegion>
      ) : <ReviewKeyboardRegion colors={colors} focusRef={activeEditor} handlers={keyHandlers} enabled={!!preferences?.vim && !!patch && !draftAnchor}>
        <View ref={diffScrollSurface} style={{ flex: 1, minHeight: 0 }} onLayout={(event) => {
            scrollBox.current.height = event.nativeEvent.layout.height;
            diffScrollSurface.current?.measureInWindow((_x, y, _width, height) => { scrollBox.current = { y, height }; });
          }}>
        <ScrollView ref={diffScroll} keyboardShouldPersistTaps="handled" scrollEventThrottle={16}
          scrollEnabled={Platform.OS === "web" || !range.dragging}
          onContentSizeChange={(_width, height) => {
            scrollMax.current = Math.max(0, height - scrollBox.current.height);
            if (savedScroll.current !== undefined) {
              diffScroll.current?.scrollTo({ y: savedScroll.current, animated: false });
              savedScroll.current = undefined;
            }
          }}
          onScroll={({ nativeEvent }) => {
            scrollY.current = nativeEvent.contentOffset.y;
            range.onScrollOffset(scrollY.current);
          }}>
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
          {historySha && !commit && <Text style={{ color: colors.foregroundMuted }}>
            {commitQuery.isFetching ? "Reading commit…" : "This commit is unavailable."}
          </Text>}
          {commit && (
            <View style={{ gap: 4 }}>
              <Text accessibilityRole="header" style={{ color: colors.foreground }}>{commit.commit.subject}</Text>
              <Text style={{ color: colors.foregroundMuted }}>{commit.commit.author} · {commit.commit.date.slice(0, 10)} · {commit.commit.sha}</Text>
              {commit.commit.message !== commit.commit.subject && <Text selectable style={{ color: colors.foreground }}>{commit.commit.message}</Text>}
            </View>
          )}
          {selectedFile && (
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <Text accessibilityRole="header" selectable style={{ color: colors.foreground, fontFamily: "monospace", flexShrink: 1 }}>{selectedFile.path}</Text>
                <ReviewButton colors={colors} label="Viewed" selected={viewed.has(selectedFile.path)}
                  disabled={viewedPending} run={() => void toggleViewed(selectedFile.path)} />
              </View>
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
              {!draftAnchor && (
                <Pressable accessibilityRole="button" accessibilityLabel="Add comment" disabled={!range.range}
                  {...range.commentButtonProps(() => composeDraft())}
                  style={{ alignSelf: "flex-start", padding: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 6 }}>
                  <Text style={{ color: colors.foreground }}>Add comment</Text>
                </Pressable>
              )}
              {patchQuery.isFetching && <Text style={{ color: colors.foregroundMuted }}>Reading diff…</Text>}
              {patchError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{patchError}</Text>}
              {patch !== undefined && (
                <DiffView key={lineKey} range={range} colors={colors} codeTypography={codeTypography} syntax={diffSyntax.data}
                  occurrences={occurrenceColumns(selectedFile.path)}
                  onSymbol={(position, column, menu) => selectSymbol({ path: selectedFile.path, ...position, column }, menu)} patch={patch} mode={diffMode} active={activeLines[lineKey]}
                  onActivate={(position) => {
                    selectEditorLine(position);
                    range.select(position);
                    if (preferences?.vim) activeEditor.current?.focus();
                  }} />
              )}
            </>
          )}
          {!selectedFile && renderResult()}
          {loadedPR && <Text selectable style={{ color: colors.foregroundMuted }}>Review worktree · {loadedPR.worktree}</Text>}
        </View>
      </ScrollView></View></ReviewKeyboardRegion>}
    </ReviewLayout>
  </>;
}
