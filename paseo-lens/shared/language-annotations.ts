import { isLanguageInteger, isLanguageRecord, parseLanguagePosition, parseLanguageRange } from "./language-position";

const MAX_TOKENS = 120_000;
const MAX_ANNOTATIONS = 1_000;
const MAX_LABEL = 200;
const MAX_MODIFIER_MASK = 0xffff_ffff;

export interface SemanticLegend {
  tokenTypes: readonly string[];
  tokenModifiers: readonly string[];
}

export interface SemanticToken {
  line: number;
  character: number;
  length: number;
  type: string;
  modifiers: string[];
}

export interface InlayHint {
  line: number;
  character: number;
  label: string;
  kind: "type" | "parameter" | "other";
}

export interface CodeLensLine {
  line: number;
  character: number;
  label: string;
}

interface SemanticSegment {
  text: string;
  character: number;
  type?: string;
  modifiers?: string[];
}

export function parseSemanticTokens(value: unknown, legend?: SemanticLegend, lines?: readonly string[]): SemanticToken[] {
  if (!legend || !isLanguageRecord(value) || !Array.isArray(value.data) || value.data.length % 5 !== 0) return [];
  let line = 0;
  let character = 0;
  const tokens: SemanticToken[] = [];
  for (let index = 0; index < Math.min(value.data.length, MAX_TOKENS * 5); index += 5) {
    const [deltaLine, deltaStart, length, typeIndex, modifierMask] = value.data.slice(index, index + 5);
    if (!isLanguageInteger(deltaLine) || !isLanguageInteger(deltaStart)) break;
    line += deltaLine;
    character = deltaLine === 0 ? character + deltaStart : deltaStart;
    if (!isLanguageInteger(line) || !isLanguageInteger(character)) break;
    if (!isLanguageInteger(length) || length === 0 || !isLanguageInteger(typeIndex) ||
        !isLanguageInteger(modifierMask) || modifierMask > MAX_MODIFIER_MASK) continue;
    const type = legend.tokenTypes[typeIndex];
    const end = character + length;
    if (!type || !parseLanguagePosition({ line, character }, lines) ||
        !parseLanguagePosition({ line, character: end }, lines)) continue;
    const modifiers = legend.tokenModifiers.slice(0, 32).filter((_, bit) => (modifierMask & (1 << bit)) !== 0);
    tokens.push({ line, character, length, type, modifiers });
  }
  return tokens;
}

/** Split a single source line without inserting any annotation text into its coordinates. */
export function semanticLineSegments(text: string, tokens: readonly SemanticToken[]): SemanticSegment[] {
  const result: SemanticSegment[] = [];
  let position = 0;
  for (const token of tokens) {
    const end = token.character + token.length;
    if (token.character < position || end > text.length) continue;
    if (position < token.character) result.push({ text: text.slice(position, token.character), character: position });
    result.push({ text: text.slice(token.character, end), character: token.character, type: token.type, modifiers: token.modifiers });
    position = end;
  }
  if (position < text.length || result.length === 0) result.push({ text: text.slice(position), character: position });
  return result;
}

export function parseInlayHints(value: unknown, lines?: readonly string[]): InlayHint[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_ANNOTATIONS).flatMap((hint) => {
    if (!isLanguageRecord(hint)) return [];
    const position = parseLanguagePosition(hint.position, lines);
    const label = typeof hint.label === "string" ? hint.label : Array.isArray(hint.label)
      ? hint.label.slice(0, 32).map((part) => isLanguageRecord(part) && typeof part.value === "string" ? part.value : "").join("")
      : "";
    if (!position || !label.trim()) return [];
    const kind = hint.kind === 1 ? "type" : hint.kind === 2 ? "parameter" : "other";
    return [{ ...position, label: label.slice(0, MAX_LABEL), kind }];
  });
}

export function parseCodeLenses(value: unknown, lines?: readonly string[]): CodeLensLine[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_ANNOTATIONS).flatMap((lens) => {
    if (!isLanguageRecord(lens) || !isLanguageRecord(lens.command)) return [];
    const range = parseLanguageRange(lens.range, lines);
    const title = lens.command.title;
    if (!range || typeof title !== "string" || !title.trim() || !informationalCodeLens(lens.command.command, title)) return [];
    return [{ ...range.start, label: title.trim().slice(0, MAX_LABEL) }];
  });
}

function informationalCodeLens(command: unknown, title: string): boolean {
  if (typeof command !== "string" || !command) return true;
  // Command payloads never leave the parser. Only present familiar informational actions.
  return /(?:^|[._/-])(?:show|find)(?:references?|implementations?|usages?)$/iu.test(command) ||
    /^\d+\s+(?:references?|implementations?|usages?)$/iu.test(title.trim());
}
