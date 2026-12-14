import { hierarchyEntry, type HierarchyEntry } from "./lsp-inspector";

const MAX_RELATIONSHIPS = 256;
const EDGE_LABELS = {
  root: "Selected type",
  supertypes: "Supertype",
  subtypes: "Subtype",
  interfaces: "Implemented interface",
  superMethods: "Super method",
  overrides: "Override",
} as const;

export type TypeRelationship = keyof typeof EDGE_LABELS;

export interface TypeHierarchyRow extends HierarchyEntry {
  edgeLabel: typeof EDGE_LABELS[TypeRelationship];
}

/** Keep the explicit provider operation separate from the returned symbol's kind. */
export function parseTypeHierarchy(
  value: unknown,
  relation: TypeRelationship,
  ancestors?: ReadonlySet<string>,
): TypeHierarchyRow[] {
  if (!Array.isArray(value)) return [];
  const rows = new Map<string, TypeHierarchyRow>();
  for (const item of value.slice(0, MAX_RELATIONSHIPS)) {
    const entry = hierarchyEntry(item, ancestors);
    if (!entry || rows.has(entry.identity)) continue;
    rows.set(entry.identity, { ...entry, edgeLabel: EDGE_LABELS[relation] });
  }
  return [...rows.values()];
}
