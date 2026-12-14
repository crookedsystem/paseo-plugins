import type { CodeLensLine, InlayHint, SemanticToken } from "../shared/language-annotations";
import {
  hiddenFoldingRanges, isFoldedLine, revealFoldedLine, type FoldingRegion,
} from "../shared/language-folds";
import { diagnosticsAtLine, type ReviewDiagnostic } from "../shared/language-diagnostics";
import type { LanguageRange } from "../shared/language-position";
import { ReviewButton } from "./review-layout";
import { SymbolText } from "./symbol-text";
import { codeTextProps, type CodeTypography } from "./code-typography";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

type Colors = PluginScreenProps["theme"]["colors"];

export function SourceView({ text, line, column, colors, codeTypography, onSelectLine, onSymbol, occurrences, annotations, folds, selection, diagnostics }: {
  text: string;
  line: number;
  column: number;
  colors: Colors;
  codeTypography: CodeTypography;
  onSelectLine?(line: number): void;
  diagnostics?: ReviewDiagnostic[];
  folds?: FoldingRegion[];
  selection?: LanguageRange;
  annotations?: { tokens: SemanticToken[]; hints: InlayHint[]; lenses: CodeLensLine[] };
  occurrences?: ReadonlyMap<number, ReadonlySet<number>>;
  onSymbol?(line: number, column: number, menu: boolean): void;
}) {
  const scroll = useRef<ScrollView>(null);
  const lines = useMemo(() => text.replace(/\n$/, "").split("\n"), [text]);
  const lineNumberWidth = Math.max(38, Math.ceil(String(lines.length).length * codeTypography.fontSize * 0.75));
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const regions = folds ?? [];
  const visible = revealFoldedLine(regions, folded, line - 1);
  const hidden = hiddenFoldingRanges(regions, visible);

  function toggleFold(id: string) {
    const next = new Set(visible);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setFolded(next);
  }

  return (
    <ScrollView ref={scroll} style={{ flex: 1, minWidth: 0 }}>
      {lines.map((value, index) => {
        if (isFoldedLine(hidden, index)) return null;
        const fold = regions.find((region) => region.startLine === index);
        const withinSelection = selection && index >= selection.start.line &&
          (index < selection.end.line || index === selection.end.line && selection.end.character > 0);
        const number = index + 1;
        const active = number === line;
        const tokens = annotations?.tokens.filter((token) => token.line === index);
        const labels = [...(annotations?.lenses ?? []), ...(annotations?.hints ?? [])].filter((entry) => entry.line === index);
        const problems = diagnosticsAtLine(diagnostics ?? [], index);
        const source = value.replace(/\r$/, "");
        return (
          <View
            key={number}
            onLayout={active ? ({ nativeEvent }) => scroll.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 70), animated: false }) : undefined}
            style={{ flexDirection: "row", paddingVertical: 4, paddingHorizontal: 4, gap: 8, backgroundColor: active || withinSelection ? colors.surface2 : colors.surface0 }}
          >
            <Pressable accessibilityRole="button" accessibilityLabel={`Select source line ${number}`} onPress={() => onSelectLine?.(number)}>
              <Text {...codeTextProps} style={{ width: lineNumberWidth, textAlign: "right", color: active ? colors.accent : colors.foregroundMuted, ...codeTypography }}>{number}</Text>
            </Pressable>
            {fold && <ReviewButton colors={colors} label={visible.has(fold.id) ? "Expand code fold" : "Collapse code fold"}
              icon={visible.has(fold.id) ? "ChevronRight" : "ChevronDown"} iconOnly run={() => toggleFold(fold.id)} />}
            <View style={{ flex: 1, minWidth: 0 }}>
            {problems.map((problem) => <Text key={problem.id}
              accessibilityLabel={`${problem.severity}: ${problem.message}`}
              style={{ color: problem.severity === "error" ? colors.statusDanger : colors.statusWarning, fontSize: 11 }}>
              {problem.severity} · {problem.message}
            </Text>)}
            {labels.length > 0 && <Text style={{ color: colors.foregroundMuted, fontSize: 10 }}>{labels.map((entry) => entry.label).join(" · ")}</Text>}
            <Text {...codeTextProps} selectable style={{ flex: 1, minWidth: 0, flexShrink: 1, color: colors.foreground, ...codeTypography }}>
              {onSymbol
                ? <SymbolText source={source || " "} colors={colors} matches={occurrences?.get(number)} tokens={tokens} onSymbol={(column, menu) => onSymbol(number, column, menu)} />
                : active ? <>{source.slice(0, column - 1)}<Text style={{ backgroundColor: colors.accent, color: colors.accentForeground }}>
                    {source[column - 1] ?? " "}
                  </Text>{source.slice(column)}</> : source || " "}
            </Text>
            {fold && visible.has(fold.id) && <Text style={{ color: colors.foregroundMuted, fontSize: 10 }}>
              {fold.collapsedText ?? `${fold.endLine - fold.startLine} folded lines`}
            </Text>}
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}
