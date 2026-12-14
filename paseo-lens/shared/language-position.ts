export interface LanguagePosition {
  line: number;
  character: number;
}

export interface LanguageRange {
  start: LanguagePosition;
  end: LanguagePosition;
}

export function isLanguageRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isLanguageInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function compareLanguagePositions(first: LanguagePosition, second: LanguagePosition): number {
  return first.line - second.line || first.character - second.character;
}

export function parseLanguagePosition(value: unknown, lines?: readonly string[]): LanguagePosition | undefined {
  if (!isLanguageRecord(value) || !isLanguageInteger(value.line) || !isLanguageInteger(value.character)) return;
  const { line, character } = value;
  if (lines && (line >= lines.length || character > lines[line].length || splitsSurrogate(lines[line], character))) return;
  return { line, character };
}

export function parseLanguageRange(value: unknown, lines?: readonly string[]): LanguageRange | undefined {
  if (!isLanguageRecord(value)) return;
  const start = parseLanguagePosition(value.start, lines);
  const end = parseLanguagePosition(value.end, lines);
  if (!start || !end || compareLanguagePositions(start, end) > 0) return;
  return { start, end };
}

function splitsSurrogate(text: string, character: number): boolean {
  const unit = text.charCodeAt(character);
  return unit >= 0xdc00 && unit <= 0xdfff;
}
