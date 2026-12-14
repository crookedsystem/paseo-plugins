import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import type { HierarchyEntry, InspectorLocation } from "../shared/lsp-inspector";
import type { NavigationTarget } from "../shared/navigation-targets";
import { ReviewButton } from "./review-layout";

type Colors = PluginScreenProps["theme"]["colors"];
type Row = HierarchyEntry & { edgeLabel: string; callSites?: InspectorLocation[] };

export function HierarchyInspector({ colors, queryKey, relations, root, load, preview }: {
  colors: Colors;
  queryKey: readonly unknown[];
  relations: Array<{ id: string; label: string }>;
  root: () => Promise<Row[]>;
  load(row: Row, relation: string, ancestors: ReadonlySet<string>): Promise<Row[]>;
  preview(target: NavigationTarget): void;
}) {
  const [relation, setRelation] = useState(relations[0].id);
  const [parents, setParents] = useState<Row[]>([]);
  const parent = parents.at(-1);
  const query = useQuery({
    queryKey: [...queryKey, relation, parents.map((row) => row.id)],
    queryFn: () => parent ? load(parent, relation, new Set(parents.map((row) => row.identity))) : root(),
    retry: false,
  });
  return (
    <View style={{ gap: 6 }}>
      <View style={{ gap: 5, flexDirection: "row", flexWrap: "wrap" }}>
        {relations.map((item) => (
          <ReviewButton key={item.id} colors={colors} label={item.label} selected={item.id === relation}
            run={() => setRelation(item.id)} />
        ))}
        {parent && <ReviewButton colors={colors} label="Back one hierarchy level" run={() => setParents(parents.slice(0, -1))} />}
      </View>
      {parent && <Text style={{ color: colors.foregroundMuted }}>{parents.map((row) => row.name).join(" → ")}</Text>}
      {query.isFetching && <Text style={{ color: colors.foregroundMuted }}>Reading hierarchy…</Text>}
      {query.isError && <Text accessibilityRole="alert" style={{ color: colors.statusWarning }}>{query.error.message}</Text>}
      {query.data?.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No related symbols.</Text>}
      {query.data?.map((row) => (
        <View key={row.identity} style={{ gap: 5, padding: 7, backgroundColor: colors.surface1 }}>
          <Text style={{ color: colors.foreground }}>{row.edgeLabel} · {row.name}</Text>
          <Text style={{ color: colors.foregroundMuted }}>{row.kind} · {row.path}:{row.line}{row.cycle ? " · Already in this path" : ""}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            <ReviewButton colors={colors} label="Preview" run={() => preview({ ...row, label: row.name })} />
            <ReviewButton colors={colors} label="Expand" disabled={row.cycle} run={() => setParents([...parents, row])} />
          </View>
          {row.callSites?.map((site) => (
            <ReviewButton key={`${site.path}:${site.line}:${site.column}`} colors={colors}
              label={`Call site · ${site.path}:${site.line}`} run={() => preview({ ...site, label: "Call site" })} />
          ))}
        </View>
      ))}
    </View>
  );
}
