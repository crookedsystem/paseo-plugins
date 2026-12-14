import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import type { NavigationTarget } from "../shared/navigation-targets";
import type { SourceText } from "../shared/source-text";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];

export function NavigationPanel({ colors, label, targets, preview, selected, busy, error, children, onClose, onPreview, onOpen }: {
  colors: Colors;
  label: string;
  targets: NavigationTarget[];
  preview: SourceText | undefined;
  selected: NavigationTarget | undefined;
  busy: boolean;
  error?: string;
  children?: ReactNode;
  onClose(): void;
  onPreview(target: NavigationTarget): void;
  onOpen(target: NavigationTarget): void;
}) {
  const previewLines = preview?.kind === "text" ? preview.text.split("\n") : [];
  const first = Math.max(0, (selected?.line ?? 1) - 3);
  const snippet = selected?.preview ?? (previewLines.length ? previewLines.slice(first, first + 5).join("\n") : undefined);
  return (
    <ScrollView contentContainerStyle={{ padding: 8, gap: 8 }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: colors.foreground, fontWeight: "700" }}>{label}</Text>
        <ReviewButton colors={colors} label="Close code results" icon="X" iconOnly run={onClose} />
      </View>
      {children}
      {busy && <Text style={{ color: colors.foregroundMuted }}>Reading pinned source…</Text>}
      {error && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{error}</Text>}
      {!busy && !error && !targets.length && !children && <Text style={{ color: colors.foregroundMuted }}>No matching locations.</Text>}
      {targets.map((target) => {
        const active = selected?.path === target.path && selected.line === target.line && selected.column === target.column;
        return (
          <View key={JSON.stringify([target.path, target.line, target.column])} style={{ gap: 5, alignItems: "flex-start" }}>
            <ReviewButton colors={colors} label={`${target.label}${target.access ? ` · ${target.access}` : ""} · ${target.path}:${target.line}`}
              selected={active} run={() => onPreview(target)} />
            {active && (
              <>
                {snippet && <Text selectable style={{ color: colors.foreground, fontFamily: "monospace" }}>{snippet}</Text>}
                {preview?.kind === "unavailable" && <Text style={{ color: colors.statusWarning }}>{preview.message}</Text>}
                <ReviewButton colors={colors} label="Open source" run={() => onOpen(target)} />
              </>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}
