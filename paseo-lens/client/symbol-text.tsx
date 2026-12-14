import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Platform, Text } from "react-native";

type Colors = PluginScreenProps["theme"]["colors"];

export function SymbolText({ source, colors, onSymbol, matches }: {
  source: string;
  colors: Colors;
  onSymbol?(column: number, menu: boolean): void;
  matches?: ReadonlySet<number>;
}) {
  if (!onSymbol) return <>{source}</>;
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
        style={matches?.has(column) ? { backgroundColor: colors.accent, color: colors.accentForeground } : undefined}
      >{token[0]}</Text>,
    );
  }
  spans.push(source.slice(offset));
  return <>{spans}</>;
}
