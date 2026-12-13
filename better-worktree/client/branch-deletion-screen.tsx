import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginScreenProps, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  type BranchDeletionConfirmation,
  branchDeletionRequestsSubscription,
  listBranchDeletionConfirmationsRpc,
  resolveBranchDeletionRpc,
} from "../shared/archive-cleanup";

type ConfirmationsState =
  | { status: "loading" }
  | { status: "ready"; confirmations: readonly BranchDeletionConfirmation[] }
  | { status: "failed"; error: string };

type BranchDeletionStyles = ReturnType<typeof createBranchDeletionStyles>;

let openBranchDeletionScreenCount = 0;

export function isBranchDeletionScreenOpen(): boolean {
  return openBranchDeletionScreenCount > 0;
}

// Lists the archived worktrees whose branch has commits no remote or other branch has, and lets the user
// delete or keep each branch. The daemon opens this screen when such a branch is found.
export function BranchDeletionScreen({ theme, layout }: PluginScreenProps) {
  const listConfirmations = useRpc(listBranchDeletionConfirmationsRpc);
  // Read through a ref so a new function identity from useRpc does not reload the list.
  const latestListConfirmations = useRef(listConfirmations);
  latestListConfirmations.current = listConfirmations;
  const resolveBranchDeletion = useRpc(resolveBranchDeletionRpc);
  const [state, setState] = useState<ConfirmationsState>({ status: "loading" });
  const [resolvingWorkspaceId, setResolvingWorkspaceId] = useState<string | null>(null);
  const styles = createBranchDeletionStyles(theme, layout.compact);

  const reloadConfirmations = useCallback(async () => {
    try {
      const { confirmations } = await latestListConfirmations.current({});
      setState({ status: "ready", confirmations });
    } catch (error) {
      setState({ status: "failed", error: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  useEffect(() => {
    void reloadConfirmations();
  }, [reloadConfirmations]);

  useEffect(() => {
    openBranchDeletionScreenCount += 1;
    return () => {
      openBranchDeletionScreenCount -= 1;
    };
  }, []);

  // A request that arrives while this screen is open updates the list here instead of opening another screen.
  useSubscription(branchDeletionRequestsSubscription, {}, () => void reloadConfirmations());

  async function resolveConfirmation(workspaceId: string, shouldDelete: boolean) {
    setResolvingWorkspaceId(workspaceId);
    try {
      await resolveBranchDeletion({ workspaceId, shouldDelete });
    } finally {
      setResolvingWorkspaceId(null);
      await reloadConfirmations();
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.title}>Delete branches of archived worktrees?</Text>
      {state.status === "loading" ? <Text style={styles.hint}>Loading…</Text> : null}
      {state.status === "failed" ? <Text style={styles.error}>{state.error}</Text> : null}
      {state.status === "ready" && state.confirmations.length === 0 ? (
        <Text style={styles.hint}>No branch is waiting for a decision.</Text>
      ) : null}
      {state.status === "ready"
        ? state.confirmations.map((confirmation) => (
            <ConfirmationCard
              key={confirmation.workspaceId}
              confirmation={confirmation}
              isResolving={resolvingWorkspaceId === confirmation.workspaceId}
              resolveConfirmation={(shouldDelete) => void resolveConfirmation(confirmation.workspaceId, shouldDelete)}
              styles={styles}
            />
          ))
        : null}
    </ScrollView>
  );
}

function ConfirmationCard({
  confirmation,
  isResolving,
  resolveConfirmation,
  styles,
}: {
  confirmation: BranchDeletionConfirmation;
  isResolving: boolean;
  resolveConfirmation(shouldDelete: boolean): void;
  styles: BranchDeletionStyles;
}) {
  const { branch, workspaceName, mainCheckout, unpushedCommits, unpushedCommitCount } = confirmation;
  const hiddenCommitCount = unpushedCommitCount - unpushedCommits.length;
  return (
    <View style={styles.card}>
      <Text style={styles.branch}>{branch}</Text>
      <Text style={styles.hint}>{workspaceName ? `${workspaceName} · ${mainCheckout}` : mainCheckout}</Text>
      <Text style={styles.label}>
        {unpushedCommitCount} commit(s) on no remote or other branch. Deleting the branch loses them.
      </Text>
      {unpushedCommits.map((commit) => (
        <Text key={commit} style={styles.commit}>
          {commit}
        </Text>
      ))}
      {hiddenCommitCount > 0 ? <Text style={styles.hint}>…and {hiddenCommitCount} more</Text> : null}
      <View style={styles.buttonRow}>
        <Pressable
          accessibilityRole="button"
          disabled={isResolving}
          onPress={() => resolveConfirmation(false)}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>Keep</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={isResolving}
          onPress={() => resolveConfirmation(true)}
          style={isResolving ? styles.disabledDangerButton : styles.dangerButton}
        >
          <Text style={styles.dangerButtonText}>{isResolving ? "Working…" : "Delete branch"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function createBranchDeletionStyles(theme: PluginTheme, isCompact: boolean) {
  const { colors } = theme;
  const button = { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 8 };
  return {
    screen: {
      gap: 12,
      padding: isCompact ? 16 : 24,
      maxWidth: 680,
      width: "100%" as const,
      backgroundColor: colors.surface0,
    },
    title: { color: colors.foreground, fontWeight: "600" as const, fontSize: 16 },
    card: { gap: 4, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 12 },
    branch: { color: colors.foreground, fontWeight: "600" as const },
    label: { color: colors.foreground, marginTop: 8 },
    commit: { color: colors.foregroundMuted, fontFamily: "monospace", fontSize: 12 },
    hint: { color: colors.foregroundMuted, fontSize: 12 },
    error: { color: colors.statusDanger, fontSize: 12 },
    buttonRow: { flexDirection: "row" as const, justifyContent: "flex-end" as const, gap: 8, marginTop: 8 },
    secondaryButton: { ...button, borderWidth: 1, borderColor: colors.border },
    secondaryButtonText: { color: colors.foreground },
    dangerButton: { ...button, backgroundColor: colors.statusDanger },
    disabledDangerButton: { ...button, backgroundColor: colors.statusDanger, opacity: 0.4 },
    dangerButtonText: { color: colors.accentForeground },
  };
}
