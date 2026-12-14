const MAX_DOCUMENTATION = 8_000;
const MAX_SIGNATURES = 24;
const MAX_SIGNATURE_LABEL = 1_000;

export interface SignatureInfo {
  label: string;
  documentation?: string;
  parameterDocumentation?: string;
  activeParameter?: { start: number; end: number; label: string };
}

export interface SignatureHelp {
  activeSignature: number;
  signatures: SignatureInfo[];
}

export function parseHoverText(value: unknown): string[] {
  if (!isRecord(value)) return [];
  const contents = Array.isArray(value.contents) ? value.contents : [value.contents];
  return contents.slice(0, 12).flatMap((item) => documentedText(item) ?? []);
}

export function parseSignatureHelp(value: unknown): SignatureHelp | undefined {
  if (!isRecord(value) || !Array.isArray(value.signatures)) return undefined;
  const originalIndex = index(value.activeSignature, value.signatures.length) ?? 0;
  const signatures: SignatureInfo[] = [];
  let activeSignature = 0;
  for (const [position, candidate] of value.signatures.slice(0, MAX_SIGNATURES).entries()) {
    if (!isRecord(candidate) || typeof candidate.label !== "string" || !candidate.label.trim()) continue;
    const label = candidate.label.slice(0, MAX_SIGNATURE_LABEL);
    const documentation = documentedText(candidate.documentation);
    const selected = position === originalIndex;
    if (selected) activeSignature = signatures.length;
    const parameters = Array.isArray(candidate.parameters) ? candidate.parameters : [];
    const active = selected ? index(candidate.activeParameter ?? value.activeParameter, parameters.length) : undefined;
    const parameter = active === undefined ? undefined : parameters[active];
    const activeParameter = active !== undefined && isRecord(parameter)
      ? parameterLabel(label, parameter.label, parameters, active) : undefined;
    const parameterDocumentation = isRecord(parameter) ? documentedText(parameter.documentation) : undefined;
    signatures.push({ label, documentation, activeParameter, parameterDocumentation });
  }
  return signatures.length ? { activeSignature, signatures } : undefined;
}

function parameterLabel(
  signature: string,
  label: unknown,
  parameters: unknown[],
  active: number,
): SignatureInfo["activeParameter"] {
  if (Array.isArray(label) && label.length === 2) {
    const [start, end] = label;
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= signature.length) {
      return { start, end, label: signature.slice(start, end) };
    }
    return undefined;
  }
  if (typeof label !== "string" || !label) return undefined;
  let cursor = Math.max(0, signature.indexOf("(") + 1);
  for (let position = 0; position <= active; position++) {
    const parameter = parameters[position];
    if (!isRecord(parameter)) continue;
    const text = parameter.label;
    if (Array.isArray(text) && Number.isSafeInteger(text[1])) {
      cursor = Math.max(cursor, text[1]);
    } else if (typeof text === "string" && text) {
      const start = signature.indexOf(text, cursor);
      if (start === -1) return undefined;
      cursor = start + text.length;
      if (position === active) return { start, end: cursor, label };
    }
  }
  return undefined;
}

function documentedText(value: unknown): string | undefined {
  const plain = typeof value === "string" ? value : isRecord(value) && typeof value.value === "string" ? value.value : "";
  const text = plain.slice(0, MAX_DOCUMENTATION).split("\n")
    .filter((line) => !/^\s*(?:`{3,}|~{3,})(?:[\w.-]+)?\s*$/u.test(line)).join("\n").trim();
  return text || undefined;
}

function index(value: unknown, length: number): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < length ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
