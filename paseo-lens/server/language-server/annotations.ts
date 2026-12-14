import { parseCodeLenses, parseInlayHints } from "../../shared/language-annotations";
import type { LanguageServerConnection } from "./stdio";
import { isObject } from "./stdio";

const MAX_CODE_LENSES = 24;
const MAX_RESOLUTIONS_IN_FLIGHT = 4;

export const annotationClientCapabilities = {
  codeLens: { dynamicRegistration: false },
  inlayHint: { dynamicRegistration: false },
  semanticTokens: {
    requests: { full: true },
    tokenTypes: [
      "namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable",
      "property", "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment",
      "string", "number", "regexp", "operator", "decorator", "member",
    ],
    tokenModifiers: [
      "declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification",
      "documentation", "defaultLibrary", "local",
    ],
    formats: ["relative"],
    overlappingTokenSupport: false,
    multilineTokenSupport: false,
  },
};

export const annotationPreferences = {
  includeInlayParameterNameHints: "literals",
  includeInlayVariableTypeHints: true,
  includeInlayFunctionLikeReturnTypeHints: true,
  interactiveInlayHints: false,
};

const lensSettings = {
  referencesCodeLens: { enabled: true, showOnAllFunctions: true },
  implementationsCodeLens: { enabled: true },
};

export const annotationSettings = { typescript: lensSettings, javascript: lensSettings };

export async function readOnlyCodeLenses(
  connection: LanguageServerConnection, value: unknown, canResolve: boolean,
): Promise<unknown[]> {
  if (!Array.isArray(value)) return [];
  const items = value.slice(0, MAX_CODE_LENSES);
  const result = [];
  for (let index = 0; index < items.length; index += MAX_RESOLUTIONS_IN_FLIGHT) {
    const rows = await Promise.all(items.slice(index, index + MAX_RESOLUTIONS_IN_FLIGHT).map(async (item) => {
      if (!isObject(item)) return [];
      const lens = canResolve && !isObject(item.command)
        ? await connection.request("codeLens/resolve", item).catch(() => null)
        : item;
      return parseCodeLenses([lens]).map(({ line, character, label }) => ({
        range: { start: { line, character }, end: { line, character } },
        command: { title: label },
      }));
    }));
    result.push(...rows.flat());
  }
  return result;
}

export function readOnlyInlayHints(value: unknown) {
  return parseInlayHints(value).map(({ line, character, label, kind }) => ({
    position: { line, character },
    label,
    kind: kind === "type" ? 1 : kind === "parameter" ? 2 : undefined,
  }));
}
