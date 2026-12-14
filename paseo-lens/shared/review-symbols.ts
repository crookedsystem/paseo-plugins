import { inspectorKind, inspectorLocation, isInspectorPath, isInspectorRecord, type InspectorLocation } from "./lsp-inspector";

const MAX_SYMBOLS = 1_000;
const MAX_DEPTH = 24;

export interface ReviewSymbol extends InspectorLocation {
  id: string;
  name: string;
  kind: string;
  detail?: string;
  children: ReviewSymbol[];
}

export function parseDocumentSymbols(value: unknown, currentPath: string): ReviewSymbol[] {
  if (!Array.isArray(value) || !isInspectorPath(currentPath)) return [];
  let inspected = 0;

  function outline(items: unknown[], depth: number): ReviewSymbol[] {
    if (depth > MAX_DEPTH) return [];
    const rows: ReviewSymbol[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      if (++inspected > MAX_SYMBOLS) break;
      if (!isInspectorRecord(item)) continue;
      const legacy = isInspectorRecord(item.location);
      const location = legacy ? symbolLocation(item.location) :
        inspectorLocation(currentPath, item.selectionRange) ?? inspectorLocation(currentPath, item.range);
      if (!location || location.path !== currentPath) continue;
      const row = symbolRow(item, location);
      if (!row || seen.has(row.id)) continue;
      seen.add(row.id);
      if (!legacy && Array.isArray(item.children)) row.children = outline(item.children, depth + 1);
      rows.push(row);
    }
    return rows;
  }
  return outline(value, 0);
}

export function parseWorkspaceSymbols(value: unknown): { symbols: ReviewSymbol[]; partial: boolean } {
  if (!Array.isArray(value)) return { symbols: [], partial: false };
  let partial = value.length > MAX_SYMBOLS;
  const symbols = new Map<string, ReviewSymbol>();
  for (const item of value.slice(0, MAX_SYMBOLS)) {
    if (!isInspectorRecord(item) || !isInspectorRecord(item.location)) continue;
    const location = symbolLocation(item.location);
    if (!location) {
      if (isInspectorPath(item.location.path ?? item.location.uri)) partial = true;
      continue;
    }
    const row = symbolRow(item, location);
    if (row) symbols.set(row.id, row);
  }
  return { symbols: [...symbols.values()], partial };
}

function symbolLocation(value: unknown): InspectorLocation | undefined {
  if (!isInspectorRecord(value)) return;
  return inspectorLocation(value.path ?? value.uri, value.range);
}

function symbolRow(item: Record<string, unknown>, location: InspectorLocation): ReviewSymbol | undefined {
  if (typeof item.name !== "string" || !item.name.trim()) return;
  const name = item.name.trim().slice(0, 240);
  const kind = inspectorKind(item.kind);
  const detail = typeof item.detail === "string" ? item.detail : typeof item.containerName === "string" ? item.containerName : "";
  return {
    ...location,
    id: JSON.stringify([location.path, location.line, location.column, name, kind]),
    name,
    kind,
    detail: detail.trim().slice(0, 480) || undefined,
    children: [],
  };
}
