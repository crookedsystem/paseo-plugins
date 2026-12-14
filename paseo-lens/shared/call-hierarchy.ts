import { hierarchyEntry, inspectorLocation, isInspectorRecord, type HierarchyEntry, type InspectorLocation } from "./lsp-inspector";

const MAX_CALL_ROWS = 256;
const MAX_CALL_SITES = 200;

export type CallDirection = "root" | "incoming" | "outgoing";

export interface CallHierarchyRow extends HierarchyEntry {
  edgeLabel: "Selected callable" | "Caller" | "Callee";
  callSites: InspectorLocation[];
}

export function parseCallHierarchy(
  value: unknown,
  direction: CallDirection,
  originPath?: string,
  ancestors?: ReadonlySet<string>,
): CallHierarchyRow[] {
  if (!Array.isArray(value)) return [];
  const rows = new Map<string, CallHierarchyRow>();
  for (const item of value.slice(0, MAX_CALL_ROWS)) {
    if (!isInspectorRecord(item)) continue;
    const target = direction === "incoming" ? item.from : direction === "outgoing" ? item.to : item;
    const entry = hierarchyEntry(target, ancestors);
    if (!entry) continue;

    const edgeLabel = direction === "incoming" ? "Caller" : direction === "outgoing" ? "Callee" : "Selected callable";
    const path = direction === "incoming" ? entry.path : originPath;
    const positions = direction !== "root" && Array.isArray(item.fromRanges) ? item.fromRanges : [];
    const existing = rows.get(entry.identity);
    const sites = new Map((existing?.callSites ?? []).map((site) => [siteKey(site), site]));
    for (const candidate of positions.slice(0, MAX_CALL_SITES)) {
      const location = inspectorLocation(path, candidate);
      if (location) sites.set(siteKey(location), location);
      if (sites.size >= MAX_CALL_SITES) break;
    }
    const callSites = [...sites.values()].sort((first, second) => first.line - second.line || first.column - second.column);
    rows.set(entry.identity, { ...(existing ?? entry), edgeLabel, callSites });
  }
  return [...rows.values()];
}

function siteKey({ path, line, column, endLine, endColumn }: InspectorLocation): string {
  return JSON.stringify([path, line, column, endLine, endColumn]);
}
