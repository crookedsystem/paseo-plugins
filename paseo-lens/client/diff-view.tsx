import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { alignSplitLines, parsePatch, type DiffLine } from "../shared/patch";
import { isLineInReviewRange } from "../shared/review-range";
import { ReviewRangeHandle } from "./review-range-handle";
import type { useReviewRange } from "./use-review-range";
import { SymbolText } from "./symbol-text";
import { ReviewButton } from "./review-layout";
import { codeTextProps, type CodeTypography } from "./code-typography";
import type { SyntaxLine } from "./diff-syntax";

type Colors = PluginScreenProps["theme"]["colors"];
export type DiffMode = "Unified" | "Split";
export type LinePosition = { side: "old" | "new"; line: number };

export function DiffView({ patch, colors, codeTypography, mode, active, onActivate, range, onSymbol, occurrences, syntax }: {
  patch: string;
  colors: Colors;
  codeTypography: CodeTypography;
  mode: DiffMode;
  active: LinePosition | undefined;
  onActivate(position: LinePosition): void;
  range: ReturnType<typeof useReviewRange>;
  occurrences?: ReadonlyMap<number, ReadonlySet<number>>;
  syntax?: Partial<Record<LinePosition["side"], ReadonlyMap<number, SyntaxLine>>>;
  onSymbol?(position: LinePosition, column: number, menu: boolean): void;
}) {
  const { hunks, lineNumberDigits } = useMemo(() => {
    const hunks = parsePatch(patch);
    let maxLineNumber = 0;
    for (const { lines } of hunks) {
      for (const { oldLine, newLine } of lines) {
        maxLineNumber = Math.max(maxLineNumber, oldLine ?? 0, newLine ?? 0);
      }
    }
    return { hunks, lineNumberDigits: String(maxLineNumber).length };
  }, [patch]);
  const lineNumberWidth = Math.max(26, Math.ceil(lineNumberDigits * codeTypography.fontSize * 0.75));
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const cellProps = { colors, codeTypography, lineNumberWidth, active, onActivate, range, onSymbol, occurrences, syntax };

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
              <Text {...codeTextProps} style={{ flex: 1, color: colors.foregroundMuted, ...codeTypography }}>{hunk.heading}</Text>
              {hunk.lines.some((line) => line.kind === "context") && (
                <ReviewButton colors={colors} label={hideContext ? "Show context" : "Hide context"} run={() => toggle(index)} />
              )}
            </View>
            {mode === "Split" ? alignSplitLines(lines).map((row, rowIndex) => (
              <View key={rowIndex} style={{ flexDirection: "row", minWidth: 0 }}>
                <DiffCell line={row.old} side="old" {...cellProps} />
                <DiffCell line={row.new} side="new" {...cellProps} />
              </View>
            )) : lines.map((line, lineIndex) => (
              <DiffCell key={lineIndex} line={line} side={line.kind === "delete" ? "old" : "new"} unified {...cellProps} />
            ))}
          </View>
        );
      })}
    </View>
  );
}

function DiffCell({ line, side, unified, colors, codeTypography, lineNumberWidth, active, onActivate, range, onSymbol, occurrences, syntax }: {
  line?: DiffLine;
  side: LinePosition["side"];
  unified?: boolean;
  colors: Colors;
  codeTypography: CodeTypography;
  lineNumberWidth: number;
  active: LinePosition | undefined;
  onActivate(position: LinePosition): void;
  range: ReturnType<typeof useReviewRange>;
  occurrences?: ReadonlyMap<number, ReadonlySet<number>>;
  syntax?: Partial<Record<LinePosition["side"], ReadonlyMap<number, SyntaxLine>>>;
  onSymbol?(position: LinePosition, column: number, menu: boolean): void;
}) {
  if (!line) return <View style={{ flex: 1, backgroundColor: colors.surface1 }} />;
  const currentLine = side === "old" ? line.oldLine : line.newLine;
  const syntaxLine = currentLine === undefined ? undefined : syntax?.[side]?.get(currentLine);
  const position = currentLine === undefined ? undefined : { side, line: currentLine };
  const alternate = unified && line.kind === "context" && line.oldLine !== undefined ? { side: "old" as const, line: line.oldLine } : undefined;
  const selected = (active?.side === side && active.line === currentLine)
    || (!!position && isLineInReviewRange(range.range, position))
    || (!!alternate && isLineInReviewRange(range.range, alternate));
  const markColor = line.kind === "add" ? colors.statusSuccess : line.kind === "delete" ? colors.statusDanger : colors.foregroundMuted;
  const coordinate = (number: number | undefined, target: LinePosition["side"]) => {
    const style = { width: lineNumberWidth, textAlign: "right" as const, color: colors.foregroundMuted, ...codeTypography };
    if (number === undefined) return <Text {...codeTextProps} style={style} />;
    return <ReviewRangeHandle controller={range} position={{ side: target, line: number }}
      label={`Select ${target} line ${number}`}><Text {...codeTextProps} style={style}>{number}</Text></ReviewRangeHandle>;
  };

  return (
    <View {...(position ? range.rowProps(position, alternate) : {})}
      style={{ flex: 1, minWidth: 0 }}>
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
      <Text {...codeTextProps} style={{ width: codeTypography.fontSize, color: markColor, ...codeTypography }}>
        {line.kind === "add" ? "+" : line.kind === "delete" ? "−" : " "}
      </Text>
      <Text {...codeTextProps} selectable style={{ flex: 1, minWidth: 0, flexShrink: 1, color: colors.foreground, ...codeTypography }}>
        {position && onSymbol
          ? <SymbolText source={line.text || " "} colors={colors} matches={occurrences?.get(position.line)}
              syntax={syntaxLine?.text === line.text ? syntaxLine.spans : undefined}
              onSymbol={(column, menu) => onSymbol(position, column, menu)} />
          : line.text.length ? line.text.replace(/\t/g, "    ") : " "}
        {line.noNewline && <Text style={{ color: colors.foregroundMuted }}>  ⏎</Text>}
      </Text>
      {position && <ReviewRangeHandle controller={range} position={position} label={`Range handle for ${side} line ${currentLine}`}
        style={{ minWidth: 26, minHeight: 22, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: colors.accent, fontSize: 14 }}>+</Text>
      </ReviewRangeHandle>}
    </Pressable>
    </View>
  );
}
