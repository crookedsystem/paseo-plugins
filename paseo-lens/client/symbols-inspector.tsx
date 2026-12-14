import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { NavigationTarget } from "../shared/navigation-targets";
import type { ReviewSymbol } from "../shared/review-symbols";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];

export function SymbolsInspector({ colors, keyPrefix, outline, search, preview }: {
  colors: Colors;
  keyPrefix: readonly unknown[];
  outline(): Promise<ReviewSymbol[]>;
  search(query: string): Promise<{ symbols: ReviewSymbol[]; partial: boolean }>;
  preview(target: NavigationTarget): void;
}) {
  const [mode, setMode] = useState<"outline" | "workspace">("outline");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const result = useQuery({
    queryKey: [...keyPrefix, mode, mode === "workspace" ? query : null],
    queryFn: async () => mode === "outline" ? { symbols: await outline(), partial: false } : search(query),
    enabled: mode === "outline" || !!query,
    retry: false,
  });
  return (
    <View style={{ gap: 8 }}>
      <View style={{ gap: 5, flexDirection: "row", flexWrap: "wrap" }}>
        <ReviewButton colors={colors} label="File outline" selected={mode === "outline"} run={() => setMode("outline")} />
        <ReviewButton colors={colors} label="Workspace symbols" selected={mode === "workspace"} run={() => setMode("workspace")} />
      </View>
      {mode === "workspace" && (
        <View style={{ flexDirection: "row", gap: 5 }}>
          <TextInput accessibilityLabel="Search workspace symbols" value={filter} onChangeText={setFilter}
            onSubmitEditing={() => setQuery(filter.trim())} placeholder="Symbol name…" placeholderTextColor={colors.foregroundMuted}
            style={{ color: colors.foreground, flex: 1, padding: 6, borderColor: colors.border, borderWidth: 1, minWidth: 0 }} />
          <ReviewButton colors={colors} label="Search" disabled={!filter.trim()} run={() => setQuery(filter.trim())} />
        </View>
      )}
      {result.isFetching && <Text style={{ color: colors.foregroundMuted }}>Reading symbol index…</Text>}
      {result.isError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{result.error.message}</Text>}
      {result.data?.partial && <Text style={{ color: colors.statusWarning }}>The provider returned a partial workspace index.</Text>}
      {result.data?.symbols.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No symbols found.</Text>}
      {result.data?.symbols.map((symbol) => <SymbolBranch key={symbol.id} {...{ colors, symbol, preview }} />)}
    </View>
  );
}

function SymbolBranch({ colors, symbol, preview }: {
  colors: Colors;
  symbol: ReviewSymbol;
  preview(target: NavigationTarget): void;
}) {
  const [expanded, setExpanded] = useState(true);
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", gap: 3, flexWrap: "wrap" }}>
        {symbol.children.length > 0 && <ReviewButton colors={colors} label={expanded ? "Collapse symbol" : "Expand symbol"}
          icon={expanded ? "ChevronDown" : "ChevronRight"} iconOnly run={() => setExpanded(!expanded)} />}
        <ReviewButton colors={colors} label={`${symbol.name} · ${symbol.kind} · ${symbol.path}:${symbol.line}`}
          run={() => preview({ ...symbol, label: symbol.name })} />
      </View>
      {expanded && symbol.children.length > 0 && (
        <View style={{ marginStart: 9, paddingStart: 5, gap: 4, borderStartWidth: 1, borderColor: colors.border }}>
          {symbol.children.map((child) => <SymbolBranch key={child.id} {...{ colors, preview }} symbol={child} />)}
        </View>
      )}
    </View>
  );
}
