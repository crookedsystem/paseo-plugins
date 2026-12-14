import {
  compareLanguagePositions, isLanguageInteger, isLanguageRecord, parseLanguageRange,
  type LanguagePosition, type LanguageRange,
} from "./language-position";

const MAX_FOLDS = 4_000;
const MAX_SELECTION_DEPTH = 80;

export interface FoldingRegion {
  id: string;
  startLine: number;
  endLine: number;
  collapsedText?: string;
}

interface HiddenLines {
  start: number;
  end: number;
}

export function parseFoldingRanges(value: unknown, lineCount: number): FoldingRegion[] {
  if (!Array.isArray(value) || !isLanguageInteger(lineCount)) return [];
  const ranges = new Map<string, FoldingRegion>();
  for (const entry of value.slice(0, MAX_FOLDS)) {
    if (!isLanguageRecord(entry) || !isLanguageInteger(entry.startLine) || !isLanguageInteger(entry.endLine)) continue;
    if (entry.startLine >= entry.endLine || entry.endLine >= lineCount) continue;
    const id = `${entry.startLine}:${entry.endLine}`;
    const text = typeof entry.collapsedText === "string" ? entry.collapsedText.replace(/\s+/gu, " ").trim() : "";
    ranges.set(id, { id, startLine: entry.startLine, endLine: entry.endLine, collapsedText: text.slice(0, 80) || undefined });
  }
  return [...ranges.values()].sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
}

/** Keep each folded region's opening line visible with its original line number. */
export function hiddenFoldingRanges(folds: readonly FoldingRegion[], collapsed: ReadonlySet<string>): HiddenLines[] {
  const ranges = folds.filter((fold) => collapsed.has(fold.id)).map(({ startLine, endLine }) => ({ start: startLine + 1, end: endLine }));
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: HiddenLines[] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && last.end >= range.start - 1) last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  return merged;
}

export function isFoldedLine(ranges: readonly HiddenLines[], line: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const { start, end } = ranges[mid];
    if (line < start) high = mid - 1;
    else if (line > end) low = mid + 1;
    else return true;
  }
  return false;
}

/** Reveal a target by opening each fold that covers it, keeping all other folds collapsed. */
export function revealFoldedLine(
  folds: readonly FoldingRegion[], collapsed: ReadonlySet<string>, line: number,
): Set<string> {
  const next = new Set(collapsed);
  for (const fold of folds) {
    if (line > fold.startLine && line <= fold.endLine) next.delete(fold.id);
  }
  return next;
}

export function parseSelectionRanges(
  value: unknown, position: LanguagePosition, lines?: readonly string[],
): LanguageRange[] {
  if (!Array.isArray(value)) return [];
  const result: LanguageRange[] = [];
  let current: unknown = value[0];
  for (let depth = 0; depth < MAX_SELECTION_DEPTH && isLanguageRecord(current); depth++) {
    const range = parseLanguageRange(current.range, lines);
    if (!range || compareLanguagePositions(range.start, position) > 0 || compareLanguagePositions(range.end, position) < 0) break;
    const previous = result.at(-1);
    const first = previous ? compareLanguagePositions(range.start, previous.start) : 0;
    const last = previous ? compareLanguagePositions(range.end, previous.end) : 0;
    if (first > 0 || last < 0) break;
    if (!previous || first !== 0 || last !== 0) result.push(range);
    current = current.parent;
  }
  return result;
}
