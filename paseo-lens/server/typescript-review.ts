import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type ts from "typescript";
import {
  configuredProvider, isDocumentPosition, isWithinRoot, resolveTarget, targetLanguage, type LanguagePosition, type LanguageTarget,
} from "./language-server/targets";

export type TypeScriptCompiler = typeof import("typescript");

const MAX_FILES = 750;
const MAX_ENTRIES = 20_000;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_RESULTS = 80;

export interface TypeScriptResultLocation {
  path: string;
  line: number;
  character: number;
  label: string;
  preview: string;
}

export type TypeScriptReviewResult =
  | { status: "ready"; results: TypeScriptResultLocation[]; limitation: string }
  | { status: "stale" | "unsupported" | "missing-server" | "unavailable"; message: string };

interface ReviewProject {
  ts: TypeScriptCompiler;
  files: readonly ts.SourceFile[];
  checker: ts.TypeChecker;
  source: ts.SourceFile;
  token: ts.Node;
  location(node: ts.Node, label: string): TypeScriptResultLocation | null;
}

export async function analyzeTypeScriptReview(
  target: LanguageTarget,
  position: LanguagePosition,
  limitation: string,
  analyze: (project: ReviewProject) => (TypeScriptResultLocation | null)[],
): Promise<TypeScriptReviewResult> {
  if (!targetLanguage(target.path)) {
    return { status: "unsupported", message: "This analysis supports TypeScript and JavaScript source." };
  }
  const scoped = await resolveTarget(target);
  if (!scoped) return { status: "stale", message: "The selected revision is no longer available for analysis." };
  if (!isDocumentPosition(target.text, position)) {
    return { status: "unsupported", message: "Select a position in the displayed source." };
  }

  const ts = await trustedCompiler(scoped.root, process.env);
  if (!ts) {
    return { status: "missing-server", message: "Configure TypeScript 5 or later on the workspace host." };
  }
  try {
    const program = createReviewProgram(ts, scoped.root, fileURLToPath(scoped.uri));
    const source = program.getSourceFile(fileURLToPath(scoped.uri));
    if (!source || source.text !== target.text) {
      return { status: "stale", message: "The selected file changed during analysis." };
    }
    const offset = source.getPositionOfLineAndCharacter(position.line, position.character);
    const positions = analyze({
      ts, files: program.getSourceFiles(), checker: program.getTypeChecker(), source, token: tokenAt(source, offset),
      location: (node, label) => location(scoped.root, node, label),
    });
    if ((await resolveTarget(target))?.uri !== scoped.uri) {
      return { status: "stale", message: "The selected revision changed during analysis." };
    }

    const unique = new Map<string, TypeScriptResultLocation>();
    for (const match of positions) {
      if (!match) continue;
      const key = JSON.stringify([match.path, match.line, match.character, match.label]);
      unique.set(key, match);
      if (unique.size >= MAX_RESULTS) break;
    }
    return { status: "ready", results: [...unique.values()], limitation };
  } catch (error) {
    return {
      status: "unavailable",
      message: error instanceof ProjectBudgetExceeded
        ? "The review snapshot is too large for TypeScript analysis."
        : "The host could not analyze this TypeScript project.",
    };
  }
}

export function resolvedSymbol(ts: TypeScriptCompiler, checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const symbol = checker.getSymbolAtLocation(node);
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

export function visitNodes(root: ts.Node, visit: (node: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    visit(node);
    node.forEachChild(walk);
  };
  walk(root);
}

class ProjectBudgetExceeded extends Error {}

async function trustedCompiler(root: string, env: NodeJS.ProcessEnv): Promise<typeof ts | null> {
  const configured = env.PASEO_LENS_TSSERVER ?? (await configuredProvider(root, env))?.tsserver;
  if (!configured || !isAbsolute(configured)) return null;
  try {
    const tsserver = realpathSync(configured);
    const compiler = realpathSync(join(dirname(tsserver), "typescript.js"));
    if (basename(tsserver) !== "tsserver.js" || !statSync(tsserver).isFile() ||
        isWithinRoot(root, tsserver) || isWithinRoot(root, compiler)) return null;
    const loaded: typeof ts = createRequire(tsserver)(compiler);
    return Number(loaded.versionMajorMinor?.split(".")[0]) >= 5 &&
      typeof loaded.createProgram === "function" ? loaded : null;
  } catch {
    return null;
  }
}

function createReviewProgram(ts: TypeScriptCompiler, root: string, selected: string): ts.Program {
  let bytesRead = 0;
  const fileCache = new Map<string, string | undefined>();
  function scopedPath(path: string): string | null {
    const candidate = isAbsolute(path) ? path : resolve(root, path);
    if (!isWithinRoot(root, candidate) || relative(root, candidate).split(sep).some((part) => part.toLowerCase() === ".git")) {
      return null;
    }
    try {
      return realpathSync(candidate) === candidate ? candidate : null;
    } catch {
      return null;
    }
  }
  function exists(path: string, kind: "directory" | "file"): boolean {
    const scoped = scopedPath(path);
    if (!scoped) return false;
    try {
      const stat = statSync(scoped);
      return kind === "directory" ? stat.isDirectory() : stat.isFile() && stat.size <= MAX_FILE_BYTES;
    } catch {
      return false;
    }
  }
  function readFile(path: string): string | undefined {
    const scoped = scopedPath(path);
    if (!scoped || !exists(scoped, "file")) return undefined;
    if (fileCache.has(scoped)) return fileCache.get(scoped);
    if (fileCache.size >= MAX_FILES) throw new ProjectBudgetExceeded();
    const content = readFileSync(scoped);
    bytesRead += content.byteLength;
    if (content.byteLength > MAX_FILE_BYTES || bytesRead > MAX_TOTAL_BYTES) throw new ProjectBudgetExceeded();
    const text = content.includes(0) ? undefined : content.toString("utf8");
    fileCache.set(scoped, text);
    return text;
  }
  const fileExists = (path: string) => exists(path, "file");
  const config = ts.findConfigFile(dirname(selected), fileExists);
  const input = config ? ts.readConfigFile(config, readFile) : undefined;
  const scopedOptions = input?.config ? ts.parseJsonConfigFileContent(input.config, {
    fileExists, readFile, readDirectory: () => [], useCaseSensitiveFileNames: true,
  }, dirname(config!), undefined, config).options : {};
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    ...scopedOptions,
    allowJs: true, noEmit: true, noLib: true, typeRoots: [], types: [], plugins: undefined,
    noResolve: false, incremental: false, composite: false,
  };
  const host: ts.CompilerHost = {
    getSourceFile(path, languageVersion) {
      const text = readFile(path);
      return text === undefined ? undefined : ts.createSourceFile(path, text, languageVersion, true);
    },
    writeFile() { throw new Error("Review analysis is read-only."); },
    getCurrentDirectory: () => root,
    getDefaultLibFileName: () => "lib.d.ts",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists,
    readFile,
    directoryExists: (path) => exists(path, "directory"),
    realpath: (path) => scopedPath(path) ?? path,
  };
  return ts.createProgram({ rootNames: collectSources(root, selected), options, host });
}

function collectSources(root: string, selected: string): string[] {
  const paths = [selected];
  const pending = [root];
  let inspected = 0;
  while (pending.length > 0) {
    const directory = pending.pop()!;
    if (realpathSync(directory) !== directory) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (++inspected > MAX_ENTRIES) throw new ProjectBudgetExceeded();
      const path = join(directory, entry.name);
      if (entry.isDirectory() && entry.name.toLowerCase() !== ".git" && entry.name !== "node_modules") {
        pending.push(path);
      } else if (entry.isFile() && path !== selected && targetLanguage(path)) {
        paths.push(path);
        if (paths.length > MAX_FILES) throw new ProjectBudgetExceeded();
      }
    }
  }
  return paths;
}

function tokenAt(file: ts.SourceFile, offset: number): ts.Node {
  let node: ts.Node = file;
  while (true) {
    const next = node.getChildren(file).find((child) => offset >= child.getStart(file) && offset < child.getEnd());
    if (!next) return node;
    node = next;
  }
}

function location(root: string, node: ts.Node, label: string): TypeScriptResultLocation | null {
  const source = node.getSourceFile();
  if (!isWithinRoot(root, source.fileName)) return null;
  const path = relative(root, source.fileName).split(sep).join("/");
  if (!path || path.split("/").some((part) => part === "node_modules" || part.toLowerCase() === ".git")) return null;
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  const lineStart = source.getLineStarts()[line];
  const nextLineStart = source.getLineStarts()[line + 1] ?? source.text.length;
  const preview = source.text.slice(lineStart, nextLineStart).trim().slice(0, 300);
  return { path, line, character, label: label.slice(0, 160), preview };
}
