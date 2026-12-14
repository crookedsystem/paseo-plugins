import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { SemanticToken } from "../shared/language-annotations";
import { Platform, Text } from "react-native";

type Colors = PluginScreenProps["theme"]["colors"];

export function SymbolText({ source, colors, onSymbol, matches, tokens }: {
  source: string;
  colors: Colors;
  onSymbol?(column: number, menu: boolean): void;
  matches?: ReadonlySet<number>;
  tokens?: readonly SemanticToken[];
}) {
  if (!onSymbol) return <>{source}</>;
  const tokenTypes = new Map(tokens?.map((token) => [token.character, token.type]));
  const spans = [];
  let offset = 0;
  for (const token of source.matchAll(/[\p{ID_Start}_$][\p{ID_Continue}$]*/gu)) {
    const column = token.index + 1;
    spans.push(source.slice(offset, token.index));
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
      >{token[0]}</Text>,
    );
  }
  spans.push(source.slice(offset));
  return <>{spans}</>;
}

function semanticColor(type: string, colors: Colors): string {
  if (["class", "interface", "type", "enum", "typeParameter"].includes(type)) return colors.statusWarning;
  if (["property", "parameter", "variable"].includes(type)) return colors.statusSuccess;
  return colors.accent;
}
