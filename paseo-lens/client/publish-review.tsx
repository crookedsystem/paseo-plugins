import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  githubPublishRequest,
  type GitHubPublishAccess,
  type GitHubPublishInput,
  type GitHubPublishReceipt,
} from "../shared/github-publish";
import type { GitHubReviewDetails } from "../shared/github-review";

type Colors = PluginScreenProps["theme"]["colors"];
type Decision = GitHubPublishInput["decision"];

interface PublishReviewProps {
  colors: Colors;
  destination: string;
  review: GitHubReviewDetails;
  drafts: GitHubPublishInput["comments"];
  newRequestId(): Promise<string>;
  getAccess(): Promise<GitHubPublishAccess>;
  publish(request: GitHubPublishInput): Promise<GitHubPublishReceipt>;
  onPublished(receipt: GitHubPublishReceipt): void;
  onClose(): void;
}

const decisions: Array<{ value: Decision; title: string; description: string; icon: string }> = [
  { value: "COMMENT", title: "Comment", description: "Leave feedback on the pull request.", icon: "MessageSquare" },
  { value: "APPROVE", title: "Approve", description: "Signal that the changes are ready to merge.", icon: "Check" },
  { value: "REQUEST_CHANGES", title: "Request changes", description: "Ask the author to address feedback before merging.", icon: "CircleAlert" },
];

// Preserve retry identity when a user closes and reopens the same composer.
const attempts = new Map<string, string>();
const MAX_RECENT_ATTEMPTS = 32;

export function PublishReview({
  colors, destination, review, drafts, getAccess, newRequestId, publish, onPublished, onClose,
}: PublishReviewProps) {
  const [summary, setSummary] = useState("");
  const [decision, setDecision] = useState<Decision>("COMMENT");
  const [excluded, setExcluded] = useState(() => new Set<string>());
  const [validation, setValidation] = useState<string>();
  const submitting = useRef(false);
  const access = useQuery({
    queryKey: ["paseo-lens-publish-access", review.worktree, review.headSha],
    queryFn: getAccess,
    refetchOnMount: "always",
    retry: false,
    networkMode: "always",
  });
  const submission = useMutation({ mutationFn: publish, retry: false, networkMode: "always" });
  const account = access.data;
  const available = !access.isFetching && !access.isError && account;
  const selected = drafts.filter((draft) => !excluded.has(draft.id));
  const canSubmit = !!available && decisionAllowed(account, decision) && !submission.isPending;
  const submissionError = submission.isError ? safeMessage(submission.error, "Could not publish the review.") : undefined;
  const awaitingConfirmation = !!submissionError && /unconfirmed|did not confirm submission|pending review for this submission/i.test(submissionError);
  const editingDisabled = submission.isPending || awaitingConfirmation;
  const feedback = validation ?? submissionError;

  function toggleDraft(id: string) {
    setExcluded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setValidation(undefined);
    submission.reset();
  }

  async function submit() {
    if (!account || !canSubmit || submitting.current) return;
    const content = { account: account.author, headSha: review.headSha, decision, body: summary, comments: selected };
    const key = JSON.stringify([review.url, content]);
    submitting.current = true;
    let requestId: string;
    try {
      requestId = attempts.get(key) ?? await newRequestId();
    } catch {
      setValidation("Could not start the submission. Check the host connection.");
      submitting.current = false;
      return;
    }
    const request = githubPublishRequest.safeParse({ ...content, requestId });
    if (!request.success) {
      setValidation(request.error.issues[0].message);
      submitting.current = false;
      return;
    }
    attempts.delete(key);
    attempts.set(key, requestId);
    if (attempts.size > MAX_RECENT_ATTEMPTS) {
      const first = attempts.keys().next();
      if (!first.done) attempts.delete(first.value);
    }
    setValidation(undefined);
    try {
      const receipt = await submission.mutateAsync(request.data);
      onPublished(receipt);
      attempts.delete(key);
    } catch {
      // The mutation retains the failure and the request ID remains available for retry.
    } finally {
      submitting.current = false;
    }
  }

  const close = () => { if (!submitting.current) onClose(); };
  return (
    <Modal title="Publish to PR" icon={<Icon name="Send" size={18} color={colors.accent} />} open onOpenChange={(open) => {
      if (!open) close();
    }}>
      <Modal.Content contentContainerStyle={{ padding: 18, gap: 14 }}>
        <Text selectable style={{ color: colors.foregroundMuted }}>{destination}</Text>
        {access.isFetching && <Text accessibilityLiveRegion="polite" style={{ color: colors.foregroundMuted }}>Checking the GitHub account…</Text>}
        {available && <Text style={{ color: colors.foregroundMuted }}>Publishing as {account.author}</Text>}
        {available && account.message && <Feedback colors={colors} value={account.message} />}
        {access.isError && (
          <View style={{ gap: 6 }}>
            <Feedback colors={colors} value={safeMessage(access.error, "Could not check access to this pull request.")} />
            <DialogButton colors={colors} label="Retry access check" onPress={() => void access.refetch()} />
          </View>
        )}
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: colors.foreground, fontWeight: "600" }}>Review summary</Text>
            <Text style={{ color: colors.foregroundMuted }}>{decision === "REQUEST_CHANGES" ? "Required" : "Optional"}</Text>
          </View>
          <TextInput
            accessibilityLabel="Review summary"
            editable={!editingDisabled}
            multiline
            maxLength={65000}
            placeholder="Share your overall feedback…"
            placeholderTextColor={colors.foregroundMuted}
            style={{
              minHeight: 80, borderWidth: 1, borderRadius: 6, borderColor: colors.border,
              padding: 10, textAlignVertical: "top", color: colors.foreground, backgroundColor: colors.surface0,
            }}
            value={summary}
            onChangeText={(value) => { setSummary(value); setValidation(undefined); submission.reset(); }}
          />
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel="Review decision" style={{ gap: 5 }}>
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>Review decision</Text>
          {decisions.map((choice) => {
            const checked = choice.value === decision;
            const disabled = editingDisabled || !available || !decisionAllowed(account, choice.value);
            return (
              <Pressable
                key={choice.value}
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled }}
                disabled={disabled}
                onPress={() => { setDecision(choice.value); setValidation(undefined); submission.reset(); }}
                style={{
                  flexDirection: "row", alignItems: "center", gap: 8, padding: 8,
                  borderRadius: 6, borderWidth: 1, borderColor: checked ? colors.accent : colors.border,
                  backgroundColor: checked ? colors.surface2 : colors.surface1, opacity: disabled && !checked ? 0.55 : 1,
                }}
              >
                <Icon name={checked ? "CircleDot" : "Circle"} size={16} color={checked ? colors.accent : colors.foregroundMuted} />
                <Icon name={choice.icon} size={14} color={colors.foregroundMuted} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ color: colors.foreground, fontWeight: "600" }}>{choice.title}</Text>
                  <Text style={{ color: colors.foregroundMuted }}>{choice.description}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
        {drafts.length > 0 && (
          <View style={{ gap: 5 }}>
            <Text style={{ color: colors.foreground, fontWeight: "600" }}>Inline drafts · {selected.length} selected</Text>
            {drafts.map((draft) => {
              const checked = !excluded.has(draft.id);
              const range = draft.startLine === draft.endLine ? draft.endLine : `${draft.startLine}–${draft.endLine}`;
              return (
                <Pressable
                  key={draft.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked, disabled: editingDisabled }}
                  disabled={editingDisabled}
                  onPress={() => toggleDraft(draft.id)}
                  style={{
                    flexDirection: "row", gap: 8, borderWidth: 1, borderColor: colors.border,
                    padding: 8, borderRadius: 6,
                  }}
                >
                  <Icon name={checked ? "SquareCheck" : "Square"} size={16} color={checked ? colors.accent : colors.foregroundMuted} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: colors.foreground }}>{draft.path}:{range} · {draft.side === "old" ? "Old" : "New"}</Text>
                    <Text style={{ color: colors.foregroundMuted }}>{draft.body}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
        {!!feedback && <Feedback colors={colors} value={feedback} />}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }}>
          <DialogButton colors={colors} label="Cancel" onPress={close} disabled={submission.isPending} />
          <DialogButton
            colors={colors}
            label={submission.isPending ? "Publishing…" : awaitingConfirmation ? "Check submission" : submission.isError ? "Retry publication" : "Publish review"}
            onPress={() => void submit()}
            disabled={!canSubmit}
            primary
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}

function decisionAllowed(access: GitHubPublishAccess, decision: Decision) {
  switch (decision) {
    case "COMMENT": return access.canComment;
    case "APPROVE": return access.canApprove;
    case "REQUEST_CHANGES": return access.canRequestChanges;
  }
}

function DialogButton({ colors, label, onPress, disabled, primary }: {
  colors: Colors; label: string; onPress(): void; disabled?: boolean; primary?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={{
        alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, padding: 8, borderRadius: 6,
        borderWidth: 1, borderColor: primary ? colors.accent : colors.border,
        backgroundColor: primary ? colors.accent : colors.surface1, opacity: disabled ? 0.55 : 1,
      }}>
      {primary && <Icon name="Send" size={14} color={colors.accentForeground} />}
      <Text style={{ color: primary ? colors.accentForeground : colors.foreground, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

function Feedback({ colors, value }: { colors: Colors; value: string }) {
  return <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{value}</Text>;
}

function safeMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
