import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MAX_DOCUMENT_BYTES = 1024 * 1024;
const LANGUAGES = {
  ".ts": "typescript",
  ".tsx": "typescriptreact",
  ".js": "javascript",
  ".jsx": "javascriptreact",
  ".mts": "typescript",
  ".cts": "typescript",
  ".mjs": "javascript",
  ".cjs": "javascript",
} as const;

export interface LanguageTarget {
  workspaceId: string;
  revision: string;
  root: string;
  path: string;
  text: string;
  validate(): Promise<boolean>;
}

export interface LanguagePosition {
  line: number;
  character: number;
}

function isRepositoryPath(path: string): boolean {
  return path.length > 0 && !isAbsolute(path) && !/[\\:\u0000]/u.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

function relativeRepositoryPath(root: string, absolute: string): string | null {
  const path = relative(root, absolute).split(sep).join("/");
  return isRepositoryPath(path) ? path : null;
}

export function isWithinRoot(root: string, absolute: string): boolean {
  const path = relative(root, absolute);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}

export async function lspUriToPath(root: string, uri: string): Promise<string | null> {
  try {
    const canonicalRoot = await realpath(root);
    const url = new URL(uri);
    if (url.protocol !== "file:" || url.host || url.search || url.hash) return null;
    const absolute = fileURLToPath(url);
    const path = relativeRepositoryPath(canonicalRoot, absolute);
    if (!path) return null;
    const canonicalFile = await realpath(absolute);
    return relativeRepositoryPath(canonicalRoot, canonicalFile) === path ? path : null;
  } catch {
    return null;
  }
}

export function targetLanguage(path: string): string | undefined {
  const extension = extname(path).toLowerCase();
  return Object.hasOwn(LANGUAGES, extension) ? LANGUAGES[extension as keyof typeof LANGUAGES] : undefined;
}

export async function resolveTarget(target: LanguageTarget): Promise<{ root: string; uri: string } | null> {
  if (!isAbsolute(target.root) || !isRepositoryPath(target.path) || target.text.includes("\u0000") ||
      Buffer.byteLength(target.text) > MAX_DOCUMENT_BYTES) return null;

  try {
    if (!await target.validate()) return null;
    const root = await realpath(target.root);
    const absolute = resolve(root, target.path);
    if (await realpath(absolute) !== absolute) return null;
    const file = await stat(absolute);
    if (!file.isFile() || file.size > MAX_DOCUMENT_BYTES) return null;
    const text = await readFile(absolute, "utf8");
    if (text !== target.text || !await target.validate()) return null;
    return { root, uri: pathToFileURL(absolute).href };
  } catch {
    return null;
  }
}

export function isDocumentPosition(text: string, position: LanguagePosition): boolean {
  if (![position.line, position.character].every((value) => Number.isSafeInteger(value) && value >= 0)) {
    return false;
  }
  const line = text.split(/\r\n|\r|\n/u)[position.line];
  if (line === undefined || position.character > line.length) return false;
  const unit = line.charCodeAt(position.character);
  return !(unit >= 0xdc00 && unit <= 0xdfff);
}

export async function configuredProvider(
  root: string,
  env: NodeJS.ProcessEnv,
): Promise<{ executable: string; tsserver: string } | null> {
  const candidate = env.PASEO_LENS_TYPESCRIPT_LANGUAGE_SERVER;
  if (!candidate || !isAbsolute(candidate)) return null;
  try {
    const executable = await realpath(candidate);
    const tsserverCandidate = env.PASEO_LENS_TSSERVER
      ?? resolve(dirname(executable), "../../typescript/lib/tsserver.js");
    if (!isAbsolute(tsserverCandidate)) return null;
    const tsserver = await realpath(tsserverCandidate);
    if (isWithinRoot(root, executable) || isWithinRoot(root, tsserver) || basename(tsserver) !== "tsserver.js" ||
        !(await stat(executable)).isFile() || !(await stat(tsserver)).isFile()) return null;
    await access(executable, constants.X_OK);
    return { executable, tsserver };
  } catch {
    return null;
  }
}
