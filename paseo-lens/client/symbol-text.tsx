import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { SemanticToken } from "../shared/language-annotations";
import type { ReactNode } from "react";
import { Platform, Text } from "react-native";
import type { SyntaxKind, SyntaxSpan } from "./diff-syntax";

type Colors = PluginScreenProps["theme"]["colors"];

export function SymbolText({ source, colors, onSymbol, matches, tokens, syntax }: {
  source: string;
  colors: Colors;
  onSymbol?(column: number, menu: boolean): void;
  matches?: ReadonlySet<number>;
  tokens?: readonly SemanticToken[];
  syntax?: readonly SyntaxSpan[];
}) {
  const tokenTypes = new Map(tokens?.map((token) => [token.character, token.type]));
  let syntaxIndex = 0;
  function renderText(from: number, to: number): ReactNode {
    if (!syntax?.length) return source.slice(from, to);
    const parts: ReactNode[] = [];
    while (from < to) {
      const span = syntax[syntaxIndex];
      if (!span || span.from >= to) break;
      if (span.to <= from) {
        syntaxIndex++;
        continue;
      }
      if (from < span.from) parts.push(source.slice(from, span.from));
      const start = Math.max(from, span.from);
      const end = Math.min(to, span.to);
      parts.push(<Text key={start} style={{ color: syntaxColor(span.kind, colors) }}>{source.slice(start, end)}</Text>);
      from = end;
    }
    if (from < to) parts.push(source.slice(from, to));
    return parts;
  }

  if (!onSymbol) return <>{renderText(0, source.length)}</>;
  const spans: ReactNode[] = [];
  let offset = 0;
  for (const token of source.matchAll(/[\p{ID_Start}_$][\p{ID_Continue}$]*/gu)) {
    const column = token.index + 1;
    spans.push(renderText(offset, token.index));
    offset = token.index + token[0].length;
    const contextMenu = Platform.OS === "web" ? {
      onContextMenu: (event: { preventDefault(): void; stopPropagation(): void }) => {
        event.preventDefault();
        event.stopPropagation();
        onSymbol(column, true);
      },
    } : {};
    spans.push(
      <Text
        key={column} {...contextMenu}
        accessibilityRole="button" accessibilityLabel={`Symbol ${token[0]}`}
        onPress={(event) => { event.stopPropagation(); onSymbol(column, false); }}
        onLongPress={(event) => { event.stopPropagation(); onSymbol(column, true); }}
        style={matches?.has(column) ? { backgroundColor: colors.accent, color: colors.accentForeground }
          : tokenTypes.has(token.index) ? { color: semanticColor(tokenTypes.get(token.index)!, colors) } : undefined}
      >{matches?.has(column) ? token[0] : renderText(token.index, offset)}</Text>,
    );
  }
  spans.push(renderText(offset, source.length));
  return <>{spans}</>;
}

function syntaxColor(kind: SyntaxKind, colors: Colors): string {
  switch (kind) {
    case "keyword": return colors.accent;
    case "type":
    case "literal": return colors.statusWarning;
    case "string": return colors.statusSuccess;
    case "comment": return colors.foregroundMuted;
  }
}

function semanticColor(type: string, colors: Colors): string {
  if (["class", "interface", "type", "enum", "typeParameter"].includes(type)) return colors.statusWarning;
  if (["property", "parameter", "variable"].includes(type)) return colors.statusSuccess;
  return colors.accent;
}
