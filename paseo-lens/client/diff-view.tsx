import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { alignSplitLines, parsePatch, type DiffLine } from "../shared/patch";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];
export type DiffMode = "Unified" | "Split";
export type LinePosition = { side: "old" | "new"; line: number };

export function DiffView({ patch, colors, mode, active, onActivate }: {
  patch: string;
  colors: Colors;
  mode: DiffMode;
  active: LinePosition | undefined;
  onActivate(position: LinePosition): void;
}) {
  const hunks = useMemo(() => parsePatch(patch), [patch]);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());

  function toggle(index: number) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  if (!hunks.length) {
    return <Text style={{ color: colors.foregroundMuted, padding: 12 }}>This change has no textual diff.</Text>;
  }

  return (
    <View>
      {hunks.map((hunk, index) => {
        const hideContext = collapsed.has(index);
        const lines = hideContext ? hunk.lines.filter((line) => line.kind !== "context") : hunk.lines;
        return (
          <View key={index}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, padding: 5, backgroundColor: colors.surface2 }}>
              <Text style={{ flex: 1, color: colors.foregroundMuted, fontFamily: "monospace", fontSize: 11 }}>{hunk.heading}</Text>
              {hunk.lines.some((line) => line.kind === "context") && (
                <ReviewButton colors={colors} label={hideContext ? "Show context" : "Hide context"} run={() => toggle(index)} />
              )}
            </View>
            {mode === "Split" ? alignSplitLines(lines).map((row, rowIndex) => (
              <View key={rowIndex} style={{ flexDirection: "row", minWidth: 0 }}>
                <DiffCell line={row.old} side="old" {...{ colors, active, onActivate }} />
                <DiffCell line={row.new} side="new" {...{ colors, active, onActivate }} />
              </View>
            )) : lines.map((line, lineIndex) => (
              <DiffCell key={lineIndex} line={line} side={line.kind === "delete" ? "old" : "new"} unified {...{ colors, active, onActivate }} />
            ))}
          </View>
        );
      })}
    </View>
  );
}

function DiffCell({ line, side, unified, colors, active, onActivate }: {
  line?: DiffLine;
  side: LinePosition["side"];
  unified?: boolean;
  colors: Colors;
  active: LinePosition | undefined;
  onActivate(position: LinePosition): void;
}) {
  if (!line) return <View style={{ flex: 1, backgroundColor: colors.surface1 }} />;
  const currentLine = side === "old" ? line.oldLine : line.newLine;
  const selected = active?.side === side && active.line === currentLine;
  const markColor = line.kind === "add" ? colors.statusSuccess : line.kind === "delete" ? colors.statusDanger : colors.foregroundMuted;
  const coordinate = (number: number | undefined, target: LinePosition["side"]) => (
    <Text
      onPress={number !== undefined ? (event) => {
        event.stopPropagation();
        onActivate({ side: target, line: number });
      } : undefined}
      accessibilityLabel={number !== undefined ? `${target} line ${number}` : undefined}
      style={{ color: active?.side === target && active.line === number ? colors.accent : colors.foregroundMuted, width: 30, textAlign: "right", fontFamily: "monospace", fontSize: 10 }}
    >{number}</Text>
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${side} line ${currentLine}: ${line.text}`}
      accessibilityState={{ selected }}
      onPress={currentLine !== undefined ? () => onActivate({ side, line: currentLine }) : undefined}
      style={{
        flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", paddingVertical: 4, paddingEnd: 5, gap: 4,
        backgroundColor: selected ? colors.surface2 : colors.surface0,
        borderStartWidth: 2, borderStartColor: selected ? colors.accent : line.kind === "context" ? colors.surface0 : markColor,
      }}
    >
      {unified ? <>{coordinate(line.oldLine, "old")}{coordinate(line.newLine, "new")}</> : coordinate(currentLine, side)}
      <Text style={{ width: 10, fontFamily: "monospace", color: markColor, fontSize: 11 }}>
        {line.kind === "add" ? "+" : line.kind === "delete" ? "−" : " "}
      </Text>
      <Text selectable style={{ flex: 1, minWidth: 0, flexShrink: 1, color: colors.foreground, fontFamily: "monospace", fontSize: 12 }}>
        {line.text.length ? line.text.replace(/\t/g, "    ") : " "}
        {line.noNewline && <Text style={{ color: colors.foregroundMuted }}>  ⏎</Text>}
      </Text>
    </Pressable>
  );
}
