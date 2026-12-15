import { randomUUID } from "node:crypto";
import { delimiter, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import {
  annotationClientCapabilities, annotationPreferences, annotationSettings, readOnlyCodeLenses, readOnlyInlayHints,
} from "./annotations";
import { isObject, LanguageServerConnection } from "./stdio";
import {
  configuredProvider, isDocumentPosition, isWithinRoot, lspUriToPath, resolveTarget, targetLanguage,
  type LanguagePosition, type LanguageTarget,
} from "./targets";

export { lspUriToPath } from "./targets";
export type { LanguagePosition, LanguageTarget } from "./targets";

const MAX_SESSIONS = 4;
const MAX_OPEN_DOCUMENTS = 32;
const MAX_HIERARCHY_ITEMS = 256;
const IDLE_TIMEOUT_MS = 120_000;
const RESTART_DELAY_MS = 3_000;
const POLLING_FEATURES = {
  definition: ["textDocument/definition", "definitionProvider"],
  declaration: ["textDocument/declaration", "declarationProvider"],
  implementation: ["textDocument/implementation", "implementationProvider"],
  typeDefinition: ["textDocument/typeDefinition", "typeDefinitionProvider"],
  references: ["textDocument/references", "referencesProvider"],
  hover: ["textDocument/hover", "hoverProvider"],
  signatureHelp: ["textDocument/signatureHelp", "signatureHelpProvider"],
  prepareCallHierarchy: ["textDocument/prepareCallHierarchy", "callHierarchyProvider"],
  incomingCalls: ["callHierarchy/incomingCalls", "callHierarchyProvider"],
  outgoingCalls: ["callHierarchy/outgoingCalls", "callHierarchyProvider"],
  prepareTypeHierarchy: ["textDocument/prepareTypeHierarchy", "typeHierarchyProvider"],
  supertypes: ["typeHierarchy/supertypes", "typeHierarchyProvider"],
  subtypes: ["typeHierarchy/subtypes", "typeHierarchyProvider"],
  documentSymbols: ["textDocument/documentSymbol", "documentSymbolProvider"],
  workspaceSymbols: ["workspace/symbol", "workspaceSymbolProvider"],
  foldingRanges: ["textDocument/foldingRange", "foldingRangeProvider"],
  selectionRanges: ["textDocument/selectionRange", "selectionRangeProvider"],
  highlights: ["textDocument/documentHighlight", "documentHighlightProvider"],
  inlayHints: ["textDocument/inlayHint", "inlayHintProvider"],
  semanticTokens: ["textDocument/semanticTokens/full", "semanticTokensProvider"],
  codeLenses: ["textDocument/codeLens", "codeLensProvider"],
} as const;

type PollingFeature = keyof typeof POLLING_FEATURES;
export type LanguageFeature = PollingFeature | "diagnostics";
export interface LanguageRequest {
  method: LanguageFeature;
  position?: LanguagePosition;
  range?: { start: LanguagePosition; end: LanguagePosition };
  query?: string;
  includeDeclaration?: boolean;
  itemId?: string;
}

interface Unavailable {
  status: "missing-server" | "indexing" | "unsupported" | "stale" | "unavailable";
  message: string;
}

export interface Available {
  status: "ready";
  features: LanguageFeature[];
  tokenLegend?: { tokenTypes: string[]; tokenModifiers: string[] };
}

export type LanguageStatus = Available | Unavailable;
export type LanguageResult = (Available & { value: unknown }) | Unavailable;

type HierarchyKind = "call" | "type";
interface LanguageDocument {
  diagnostics?: unknown[];
  active: number;
}

interface Session {
  connection: LanguageServerConnection;
  ready: Promise<void>;
  status: LanguageStatus;
  failedAt?: number;
  idle?: NodeJS.Timeout;
  active: number;
  root: string;
  documents: Map<string, LanguageDocument>;
  hierarchy: Map<string, { kind: HierarchyKind; item: Record<string, unknown> }>;
  resolveCodeLenses: boolean;
}

const messages = {
  "missing-server": "Set PASEO_LENS_TYPESCRIPT_LANGUAGE_SERVER in the workspace host's daemon environment, restart that daemon, and reopen the review.",
  indexing: "The language server is indexing this revision.",
  unsupported: "The language server does not provide this feature for the selected source.",
  stale: "The selected revision is no longer available for language analysis. Choose Current in History and refresh the review.",
  unavailable: "The language server could not complete the request.",
} satisfies Record<Unavailable["status"], string>;

function unavailable(status: Unavailable["status"]): Unavailable {
  return { status, message: messages[status] };
}

export class LanguageServerPool {
  private readonly sessions = new Map<string, Session>();
  private closed = false;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  async status(target: LanguageTarget): Promise<LanguageStatus> {
    const resolved = await this.selectSession(target);
    return "status" in resolved ? resolved : resolved.session.status;
  }

  async request(target: LanguageTarget, input: LanguageRequest): Promise<LanguageResult> {
    const resolved = await this.selectSession(target);
    if ("status" in resolved) return resolved;
    const { session, uri, language, key } = resolved;
    session.active++;
    try {
      await session.ready;
      if (session.status.status !== "ready") return session.status;
      if (!session.status.features.includes(input.method)) return unavailable("unsupported");
      if ((await resolveTarget(target))?.uri !== uri) return unavailable("stale");

      const params = this.params(session, uri, target.text, input);
      if (!params) return unavailable("unsupported");
      const document = this.openDocument(session, uri, language, target.text);
      if (!document) return unavailable("indexing");
      document.active++;
      try {
        return await this.readResult(session, document, target, uri, input.method, params);
      } finally {
        document.active--;
      }
    } catch {
      return unavailable("unavailable");
    } finally {
      session.active--;
      if (this.sessions.get(key) === session) this.touch(key, session);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(Array.from(this.sessions, ([key, session]) => this.remove(key, session)));
  }

  private async selectSession(target: LanguageTarget): Promise<Unavailable | {
    key: string; session: Session; language: string; uri: string;
  }> {
    if (this.closed) return unavailable("unavailable");
    const language = targetLanguage(target.path);
    if (!language) return unavailable("unsupported");
    const scoped = await resolveTarget(target);
    if (!scoped) return unavailable("stale");
    const provider = await configuredProvider(scoped.root, this.env);
    if (!provider) return unavailable("missing-server");
    if (this.closed) return unavailable("unavailable");

    const key = JSON.stringify([target.workspaceId, scoped.root, target.revision]);
    let session = this.sessions.get(key);
    if (session && !session.connection.running && (session.status.status === "ready" ||
        (session.failedAt !== undefined && Date.now() - session.failedAt >= RESTART_DELAY_MS))) {
      void this.remove(key, session);
      session = undefined;
    }
    if (!session) {
      if (this.sessions.size >= MAX_SESSIONS) {
        const idle = Array.from(this.sessions).find(([, entry]) => entry.active === 0 && entry.status.status !== "indexing");
        if (!idle) return unavailable("indexing");
        void this.remove(...idle);
      }
      session = this.start(scoped.root, provider);
      this.sessions.set(key, session);
    }
    this.touch(key, session);
    return { key, session, language, uri: scoped.uri };
  }

  private start(root: string, provider: { executable: string; tsserver: string }): Session {
    const documents: Session["documents"] = new Map();
    // Keep daemon credentials and host-specific Node launch flags out of the provider environment.
    const envKeys = ["PATH", "HOME", "USERPROFILE", "SystemRoot", "ComSpec", "TEMP", "TMP", "TMPDIR", "LANG"];
    const environment = Object.fromEntries(envKeys.map((key) => [key, this.env[key]]));
    environment.PATH = this.env.PATH?.split(delimiter)
      .filter((directory) => isAbsolute(directory) && !isWithinRoot(root, directory)).join(delimiter);
    const rootUri = pathToFileURL(root).href;
    const workspaceFolders = [{ name: "Paseo Lens", uri: rootUri }];
    const connection = new LanguageServerConnection(
      provider.executable,
      root,
      environment,
      (method, params) => {
        if (method !== "textDocument/publishDiagnostics" || !isObject(params) || typeof params.uri !== "string" ||
            !Array.isArray(params.diagnostics) || (params.version !== undefined && params.version !== 1)) return;
        const document = documents.get(params.uri);
        if (document) document.diagnostics = params.diagnostics.slice(0, 256);
      },
      (method, params) => {
        if (method === "workspace/workspaceFolders") return workspaceFolders;
        if (method === "workspace/configuration" && isObject(params) && Array.isArray(params.items)) {
          return params.items.map(() => null);
        }
        if (method === "window/workDoneProgress/create") return null;
        return undefined;
      },
    );
    const session: Session = {
      connection, ready: Promise.resolve(), status: unavailable("indexing"), active: 0,
      root, documents, hierarchy: new Map(), resolveCodeLenses: false,
    };
    session.ready = connection.request("initialize", {
      processId: process.pid,
      rootUri,
      workspaceFolders,
      capabilities: {
        general: { positionEncodings: ["utf-16"] },
        textDocument: {
          ...annotationClientCapabilities,
          definition: { linkSupport: true },
          callHierarchy: { dynamicRegistration: false },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          publishDiagnostics: { relatedInformation: true, versionSupport: true },
        },
        workspace: { workspaceFolders: true, configuration: true, applyEdit: false },
      },
      initializationOptions: {
        disableAutomaticTypingAcquisition: true,
        maxTsServerMemory: 1024,
        preferences: annotationPreferences,
        tsserver: { path: provider.tsserver, useSyntaxServer: "never" },
      },
    }).then((result) => {
      const capabilities = isObject(result) ? result.capabilities : null;
      if (!isObject(capabilities)) throw new Error("The language server did not report capabilities.");
      if (capabilities.positionEncoding && capabilities.positionEncoding !== "utf-16") {
        session.status = unavailable("unsupported");
        void connection.close();
        return;
      }
      session.status = this.capabilities(capabilities);
      const codeLenses = capabilities.codeLensProvider;
      session.resolveCodeLenses = isObject(codeLenses) && codeLenses.resolveProvider === true;
      connection.notify("initialized", {});
      connection.notify("workspace/didChangeConfiguration", { settings: annotationSettings });
    }).catch(() => {
      session.status = unavailable("unavailable");
      session.failedAt = Date.now();
      void connection.close();
    });
    return session;
  }

  private capabilities(capabilities: Record<string, unknown>): Available {
    const features = (Object.keys(POLLING_FEATURES) as PollingFeature[]).filter((feature) => {
      const requirement = capabilities[POLLING_FEATURES[feature][1]];
      return requirement === true || isObject(requirement);
    });
    const provider = capabilities.semanticTokensProvider;
    const legend = isObject(provider) ? provider.legend : null;
    if (isObject(provider) && provider.full && isObject(legend) && Array.isArray(legend.tokenTypes) &&
        legend.tokenTypes.every((entry) => typeof entry === "string") &&
        Array.isArray(legend.tokenModifiers) && legend.tokenModifiers.every((entry) => typeof entry === "string")) {
      return { status: "ready", features: [...features, "diagnostics"], tokenLegend: {
        tokenTypes: legend.tokenTypes, tokenModifiers: legend.tokenModifiers,
      } };
    }
    return { status: "ready", features: [...features.filter((feature) => feature !== "semanticTokens"), "diagnostics"] };
  }

  private params(session: Session, uri: string, text: string, input: LanguageRequest): object | null {
    const textDocument = { uri };
    switch (input.method) {
      case "workspaceSymbols":
        return { query: input.query?.slice(0, 512) ?? "" };
      case "incomingCalls":
      case "outgoingCalls":
      case "supertypes":
      case "subtypes": {
        const related = session.hierarchy.get(input.itemId ?? "");
        const kind = input.method.endsWith("Calls") ? "call" : "type";
        return related?.kind === kind ? { item: related.item } : null;
      }
      case "documentSymbols":
      case "foldingRanges":
      case "semanticTokens":
      case "codeLenses":
      case "diagnostics":
        return { textDocument };
      case "inlayHints":
        return input.range && isDocumentPosition(text, input.range.start) && isDocumentPosition(text, input.range.end)
          ? { textDocument, range: input.range } : null;
      default:
        if (!input.position || !isDocumentPosition(text, input.position)) return null;
        if (input.method === "selectionRanges") return { textDocument, positions: [input.position] };
        if (input.method === "references") {
          return { textDocument, position: input.position, context: { includeDeclaration: input.includeDeclaration ?? true } };
        }
        return { textDocument, position: input.position };
    }
  }

  private openDocument(session: Session, uri: string, languageId: string, text: string): LanguageDocument | null {
    const current = session.documents.get(uri);
    if (current) return current;
    if (session.documents.size >= MAX_OPEN_DOCUMENTS) {
      const idle = Array.from(session.documents).find(([, document]) => document.active === 0);
      if (!idle) return null;
      session.connection.notify("textDocument/didClose", { textDocument: { uri: idle[0] } });
      session.documents.delete(idle[0]);
    }
    const document = { active: 0 };
    session.documents.set(uri, document);
    session.connection.notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
    return document;
  }

  private async readResult(
    session: Session, document: LanguageDocument, target: LanguageTarget, uri: string, feature: LanguageFeature, params: object,
  ): Promise<LanguageResult> {
    if (session.status.status !== "ready") return session.status;
    let value = feature === "diagnostics"
      ? document.diagnostics
      : await session.connection.request(POLLING_FEATURES[feature][0], params);
    if (feature === "codeLenses") value = await readOnlyCodeLenses(session.connection, value, session.resolveCodeLenses);
    if (feature === "inlayHints") value = readOnlyInlayHints(value);
    if ((await resolveTarget(target))?.uri !== uri) return unavailable("stale");
    if (feature === "diagnostics" && value === undefined) return unavailable("indexing");
    return { ...session.status, value: await this.attachHierarchyIds(session, feature, value) };
  }

  private async attachHierarchyIds(session: Session, feature: LanguageFeature, value: unknown): Promise<unknown> {
    const kinds: Partial<Record<LanguageFeature, HierarchyKind>> = {
      prepareCallHierarchy: "call", incomingCalls: "call", outgoingCalls: "call",
      prepareTypeHierarchy: "type", supertypes: "type", subtypes: "type",
    };
    const kind = kinds[feature];
    if (!kind || !Array.isArray(value)) return value;
    const wrapper = feature === "incomingCalls" ? "from" : feature === "outgoingCalls" ? "to" : null;
    const result = [];
    for (const entry of value.slice(0, MAX_HIERARCHY_ITEMS)) {
      if (!isObject(entry)) continue;
      const item = wrapper ? entry[wrapper] : entry;
      if (!isObject(item) || typeof item.uri !== "string") continue;
      const path = await lspUriToPath(session.root, item.uri);
      if (!path) continue;
      if (session.hierarchy.size >= MAX_HIERARCHY_ITEMS) {
        const oldest = session.hierarchy.keys().next().value;
        if (oldest) session.hierarchy.delete(oldest);
      }
      const itemId = randomUUID();
      session.hierarchy.set(itemId, { kind, item });
      const scoped = { name: item.name, kind: item.kind, detail: item.detail, path,
        range: item.range, selectionRange: item.selectionRange, itemId };
      result.push(wrapper ? { [wrapper]: scoped, fromRanges: entry.fromRanges } : scoped);
    }
    return result;
  }

  private touch(key: string, session: Session): void {
    clearTimeout(session.idle);
    session.idle = setTimeout(() => {
      if (session.active > 0) this.touch(key, session);
      else void this.remove(key, session);
    }, IDLE_TIMEOUT_MS);
    session.idle.unref();
  }

  private async remove(key: string, session: Session): Promise<void> {
    this.sessions.delete(key);
    clearTimeout(session.idle);
    await session.connection.close();
  }
}
