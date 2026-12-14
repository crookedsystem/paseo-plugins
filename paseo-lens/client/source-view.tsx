import type { CodeLensLine, InlayHint, SemanticToken } from "../shared/language-annotations";
import { SymbolText } from "./symbol-text";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useMemo, useRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

type Colors = PluginScreenProps["theme"]["colors"];

export function SourceView({ text, line, column, colors, onSelectLine, onSymbol, occurrences, annotations }: {
  text: string;
  line: number;
  column: number;
  colors: Colors;
  onSelectLine?(line: number): void;
  annotations?: { tokens: SemanticToken[]; hints: InlayHint[]; lenses: CodeLensLine[] };
  occurrences?: ReadonlyMap<number, ReadonlySet<number>>;
  onSymbol?(line: number, column: number, menu: boolean): void;
}) {
  const scroll = useRef<ScrollView>(null);
  const lines = useMemo(() => text.replace(/\n$/, "").split("\n"), [text]);
  return (
    <ScrollView ref={scroll} style={{ flex: 1, minWidth: 0 }}>
      {lines.map((value, index) => {
        const number = index + 1;
        const active = number === line;
        const tokens = annotations?.tokens.filter((token) => token.line === index);
        const labels = [...(annotations?.lenses ?? []), ...(annotations?.hints ?? [])].filter((entry) => entry.line === index);
        const source = value.replace(/\r$/, "");
        return (
          <View
            key={number}
            onLayout={active ? ({ nativeEvent }) => scroll.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 70), animated: false }) : undefined}
            style={{ flexDirection: "row", paddingVertical: 4, paddingHorizontal: 4, gap: 8, backgroundColor: active ? colors.surface2 : colors.surface0 }}
          >
            <Pressable accessibilityRole="button" accessibilityLabel={`Select source line ${number}`} onPress={() => onSelectLine?.(number)}>
              <Text style={{ width: 44, textAlign: "right", color: active ? colors.accent : colors.foregroundMuted, fontFamily: "monospace", fontSize: 11 }}>{number}</Text>
            </Pressable>
            <View style={{ flex: 1, minWidth: 0 }}>
            {labels.length > 0 && <Text style={{ color: colors.foregroundMuted, fontSize: 10 }}>{labels.map((entry) => entry.label).join(" · ")}</Text>}
            <Text selectable style={{ flex: 1, minWidth: 0, flexShrink: 1, color: colors.foreground, fontFamily: "monospace", fontSize: 12 }}>
              {onSymbol
                ? <SymbolText source={source || " "} colors={colors} matches={occurrences?.get(number)} tokens={tokens} onSymbol={(column, menu) => onSymbol(number, column, menu)} />
                : active ? <>{source.slice(0, column - 1)}<Text style={{ backgroundColor: colors.accent, color: colors.accentForeground }}>
                    {source[column - 1] ?? " "}
                  </Text>{source.slice(column)}</> : source || " "}
            </Text>
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}
