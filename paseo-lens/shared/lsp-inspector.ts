const SYMBOL_KINDS = [
  "File", "Module", "Namespace", "Package", "Class", "Method", "Property", "Field", "Constructor", "Enum",
  "Interface", "Function", "Variable", "Constant", "String", "Number", "Boolean", "Array", "Object", "Key",
  "Null", "Enum member", "Struct", "Event", "Operator", "Type parameter",
] as const;

export interface InspectorLocation {
  path: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface HierarchyEntry extends InspectorLocation {
  id: string;
  identity: string;
  name: string;
  kind: string;
  detail?: string;
  cycle: boolean;
}

export function isInspectorRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isInspectorPath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4_096 && !/[\\:\u0000]/u.test(value) &&
    value.split("/").every((segment) => segment && segment !== "." && segment !== ".." && segment.toLowerCase() !== ".git");
}

export function inspectorKind(value: unknown): string {
  return typeof value === "number" && Number.isInteger(value) ? SYMBOL_KINDS[value - 1] ?? "Symbol" : "Symbol";
}

export function inspectorLocation(path: unknown, range: unknown): InspectorLocation | undefined {
  if (!isInspectorPath(path) || !isInspectorRecord(range)) return;
  const start = inspectorPosition(range.start);
  const end = inspectorPosition(range.end);
  if (!start || !end || start.line > end.line || (start.line === end.line && start.column > end.column)) return;
  return { path, ...start, endLine: end.line, endColumn: end.column };
}

function inspectorPosition(value: unknown): { line: number; column: number } | undefined {
  if (!isInspectorRecord(value) || !isLspInteger(value.line) || !isLspInteger(value.character)) return;
  return { line: value.line + 1, column: value.character + 1 };
}

function isLspInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0x7fff_ffff;
}

export function hierarchyEntry(value: unknown, ancestors?: ReadonlySet<string>): HierarchyEntry | undefined {
  if (!isInspectorRecord(value) || typeof value.itemId !== "string" || !value.itemId || value.itemId.length > 120 ||
      typeof value.name !== "string" || !value.name.trim()) return;
  const path = value.path ?? value.uri;
  const location = inspectorLocation(path, value.selectionRange) ?? inspectorLocation(path, value.range);
  if (!location) return;
  const identity = JSON.stringify([location.path, location.line, location.column]);
  return {
    ...location,
    id: value.itemId,
    identity,
    name: value.name.trim().slice(0, 240),
    kind: inspectorKind(value.kind),
    detail: typeof value.detail === "string" ? value.detail.trim().slice(0, 480) || undefined : undefined,
    cycle: ancestors?.has(identity) ?? false,
  };
}
