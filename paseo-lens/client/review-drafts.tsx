import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState, type ReactNode } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import type { DraftAnchor, ReviewDraft } from "../shared/drafts";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];

export function DraftComposer({ colors, anchor, saving, onSave, cancel, rangeEditor }: {
  colors: Colors;
  anchor: DraftAnchor;
  saving: boolean;
  onSave(body: string): Promise<boolean>;
  cancel(): void;
  rangeEditor?: ReactNode;
}) {
  const [body, setBody] = useState("");
  const [failed, setFailed] = useState(false);
  async function submit() {
    if (!body.trim() || saving) return;
    setFailed(!(await onSave(body.trim())));
  }
  return (
    <View style={{ padding: 10, gap: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}>
      <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "700" }}>New local draft</Text>
      <Text style={{ color: colors.foregroundMuted }}>
        {anchor.path} · {anchor.side} {anchor.startLine === anchor.endLine ? `line ${anchor.startLine}` : `lines ${anchor.startLine}–${anchor.endLine}`}
      </Text>
      {rangeEditor}
      <TextInput
        accessibilityLabel="Draft comment" value={body} onChangeText={setBody} multiline maxLength={65000}
        placeholder="Write a review comment…" placeholderTextColor={colors.foregroundMuted}
        style={{ color: colors.foreground, borderColor: colors.border, borderWidth: 1, padding: 8, minHeight: 80, textAlignVertical: "top" }}
      />
      {failed && <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>Could not save the draft. Your text is still here.</Text>}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <ReviewButton colors={colors} label="Save draft" primary disabled={saving || !body.trim()} run={() => void submit()} />
        <ReviewButton colors={colors} label="Cancel draft" disabled={saving} run={cancel} />
      </View>
    </View>
  );
}

export function DraftList({ drafts, colors, open, remove, pending }: {
  drafts: ReviewDraft[];
  colors: Colors;
  open(draft: ReviewDraft): void;
  remove(draft: ReviewDraft): void;
  pending?: boolean;
}) {
  return (
    <ScrollView contentContainerStyle={{ padding: 10, gap: 8 }}>
      {drafts.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No local drafts for this review.</Text>}
      {drafts.map((draft) => (
        <View key={draft.id} style={{ gap: 7, padding: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 5 }}>
          <Text style={{ color: colors.foregroundMuted }}>{draft.localOnly ? "Local-only draft" : "Local draft"}</Text>
          <Text selectable style={{ color: colors.foreground }}>{draft.body}</Text>
          <ReviewButton colors={colors} label={`Open ${draft.path}:${draft.startLine}`} run={() => open(draft)} />
          <ReviewButton colors={colors} label="Delete draft" disabled={pending} run={() => remove(draft)} />
        </View>
      ))}
    </ScrollView>
  );
}
