import {
  compareLanguagePositions, isLanguageRecord, parseLanguageRange, type LanguageRange,
} from "./language-position";

const MAX_DIAGNOSTICS = 500;
const SEVERITIES = ["error", "warning", "information", "hint"] as const;

export type DiagnosticSeverity = typeof SEVERITIES[number] | "unknown";

export interface ReviewDiagnostic {
  id: string;
  path: string;
  range: LanguageRange;
  message: string;
  severity: DiagnosticSeverity;
  source?: string;
  code?: string | number;
}

export function parseDiagnostics(path: string, value: unknown, lines?: readonly string[]): ReviewDiagnostic[] {
  const entries = Array.isArray(value) ? value : isLanguageRecord(value) && Array.isArray(value.items) ? value.items : [];
  const diagnostics = new Map<string, ReviewDiagnostic>();
  for (const item of entries.slice(0, MAX_DIAGNOSTICS)) {
    if (!isLanguageRecord(item) || typeof item.message !== "string" || !item.message.trim()) continue;
    const range = parseLanguageRange(item.range, lines);
    if (!range) continue;
    const severity = diagnosticSeverity(item.severity);
    const message = item.message.trim().slice(0, 5_000);
    const source = typeof item.source === "string" ? item.source.trim().slice(0, 150) : undefined;
    const code = typeof item.code === "string" ? item.code.slice(0, 100)
      : typeof item.code === "number" && Number.isFinite(item.code) ? item.code : undefined;
    const id = JSON.stringify([path, range.start, range.end, severity, source, code, message]);
    diagnostics.set(id, { id, path, range, severity, message, source, code });
  }
  return sortDiagnostics([...diagnostics.values()]);
}

function diagnosticSeverity(value: unknown): DiagnosticSeverity {
  if (value === undefined) return "error";
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= SEVERITIES.length) {
    return SEVERITIES[value - 1];
  }
  return "unknown";
}

export function sortDiagnostics(items: readonly ReviewDiagnostic[]): ReviewDiagnostic[] {
  return [...items].sort((a, b) => a.path.localeCompare(b.path) ||
    compareLanguagePositions(a.range.start, b.range.start) ||
    compareLanguagePositions(a.range.end, b.range.end) ||
    severityOrder(a.severity) - severityOrder(b.severity) || a.message.localeCompare(b.message));
}

function severityOrder(severity: DiagnosticSeverity): number {
  return severity === "unknown" ? SEVERITIES.length : SEVERITIES.indexOf(severity);
}

export function diagnosticsAtLine(items: readonly ReviewDiagnostic[], line: number): ReviewDiagnostic[] {
  return items.filter(({ range: { start, end } }) => (
    start.line <= line && (end.line > line || end.line === line && (start.line === line || end.character > 0))
  ));
}

export function stepDiagnostic(
  items: readonly ReviewDiagnostic[], selectedId: string | undefined, direction: "next" | "previous",
): ReviewDiagnostic | undefined {
  if (!items.length) return;
  const index = items.findIndex((item) => item.id === selectedId);
  if (index === -1) return direction === "next" ? items[0] : items.at(-1);
  const step = direction === "next" ? 1 : -1;
  return items[(index + step + items.length) % items.length];
}
