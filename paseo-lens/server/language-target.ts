import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { resolveTarget, targetLanguage, type LanguageTarget } from "./language-server/targets";

const MAX_ROOTS = 6;
const IDLE_MS = 180_000;
const MAX_FILES = 2_000;
const MAX_BLOB_BYTES = 1024 * 1024;
const MAX_PROJECT_BYTES = 64 * 1024 * 1024;
const READERS = 8;

type ObjectReader = (args: string[], options?: { encoding?: BufferEncoding; maxBuffer?: number }) => Promise<string>;
type LanguageSource = { kind: "tree"; tree: string; git: ObjectReader } | { kind: "index"; git: ObjectReader };

export interface LanguageRootInput {
  workspaceId: string;
  repository: string;
  revision: string;
  path: string;
  text: string;
  source: LanguageSource;
}

interface RootEntry {
  materialized: Promise<string | undefined>;
  readers: number;
  idle?: NodeJS.Timeout;
}

interface SourceBlob {
  oid: string;
  path: string;
  size?: number;
}

export class LanguageTargetStore {
  private readonly roots = new Map<string, RootEntry>();
  private closed = false;

  async withTarget<T>(input: LanguageRootInput, use: (target: LanguageTarget) => Promise<T>): Promise<T | undefined> {
    if (this.closed || !usablePath(input.path)) return;
    const object = input.source.kind === "tree" ? input.source.tree : null;
    const key = JSON.stringify([input.workspaceId, input.repository, input.revision, input.source.kind, object]);
    let entry = this.roots.get(key);
    if (!entry) {
      if (this.roots.size >= MAX_ROOTS) {
        const oldest = Array.from(this.roots).find(([, candidate]) => candidate.readers === 0);
        if (!oldest) return;
        void this.remove(...oldest);
      }
      entry = { materialized: materialize(input.source).catch(() => undefined), readers: 0 };
    }
    this.roots.delete(key);
    this.roots.set(key, entry);
    clearTimeout(entry.idle);
    entry.readers++;
    try {
      const root = await entry.materialized;
      if (!root) {
        if (this.roots.get(key) === entry) this.roots.delete(key);
        return;
      }
      const target = {
        root, workspaceId: input.workspaceId, revision: input.revision, path: input.path, text: input.text,
        validate: async () => !this.closed && this.roots.get(key) === entry,
      };
      if (!await resolveTarget(target)) return;
      return await use(target);
    } finally {
      entry.readers--;
      if (!entry.readers && this.roots.get(key) === entry) {
        entry.idle = setTimeout(() => { void this.remove(key, entry); }, IDLE_MS);
        entry.idle.unref();
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(Array.from(this.roots, ([key, entry]) => this.remove(key, entry)));
  }

  private async remove(key: string, entry: RootEntry): Promise<void> {
    this.roots.delete(key);
    clearTimeout(entry.idle);
    const root = await entry.materialized;
    if (root) await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

async function materialize(source: LanguageSource): Promise<string> {
  const files = await collectBlobs(source);
  const root = await realpath(await mkdtemp(join(tmpdir(), "paseo-lens-language-")));
  let next = 0;
  let size = 0;
  let failed = false;

  async function copyFiles(): Promise<void> {
    try {
      while (!failed && next < files.length) {
        const file = files[next++];
        const bytes = file.size ?? Number(await source.git(["cat-file", "-s", file.oid]));
        if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error("Invalid Git blob size.");
        if (bytes > MAX_BLOB_BYTES) continue;
        size += bytes;
        if (size > MAX_PROJECT_BYTES) throw new Error("The language snapshot is too large.");

        // Read object bytes directly. Checkout filters, symlinks and Git hooks are never used.
        const raw = await source.git(["cat-file", "blob", file.oid], { encoding: "latin1", maxBuffer: MAX_BLOB_BYTES });
        const content = Buffer.from(raw, "latin1");
        if (content.length !== bytes) throw new Error("The Git blob changed during the snapshot.");
        const output = join(root, file.path);
        await mkdir(dirname(output), { recursive: true, mode: 0o700 });
        await writeFile(output, content, { mode: 0o400, flag: "wx" });
      }
    } catch {
      failed = true;
    }
  }

  await Promise.all(Array.from({ length: Math.min(READERS, files.length) }, copyFiles));
  if (failed) {
    await rm(root, { recursive: true, force: true });
    throw new Error("Could not materialize the review revision.");
  }
  return root;
}

async function collectBlobs(source: LanguageSource): Promise<SourceBlob[]> {
  const tree = source.kind === "tree";
  let rows: string;
  if (tree) {
    if (!/^(?:[a-f\d]{40}|[a-f\d]{64})$/u.test(source.tree)) throw new Error("Invalid tree revision.");
    rows = await source.git(["ls-tree", "-r", "-z", "--long", source.tree], { encoding: "latin1" });
  } else {
    rows = await source.git(["ls-files", "--stage", "-z"], { encoding: "latin1" });
  }
  const files: SourceBlob[] = [];
  for (const row of rows.split("\0")) {
    const tab = row.indexOf("\t");
    if (tab < 0) continue;
    const metadata = row.slice(0, tab).split(/ +/u);
    const [mode, kindOrOid, oidOrStage, size] = metadata;
    if ((mode !== "100644" && mode !== "100755") || (tree ? kindOrOid !== "blob" : oidOrStage !== "0")) continue;
    const oid = tree ? oidOrStage : kindOrOid;
    if (!/^(?:[a-f\d]{40}|[a-f\d]{64})$/u.test(oid)) throw new Error("Invalid blob identifier.");
    let path: string;
    try {
      path = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(row.slice(tab + 1), "latin1"));
    } catch {
      continue;
    }
    if (!usablePath(path)) continue;
    // The provider indexes JavaScript, TypeScript, and JSON project inputs.
    const extension = extname(path).toLowerCase();
    if (!targetLanguage(path) && extension !== ".json" && extension !== ".jsonc") continue;
    files.push({ oid, path, size: tree ? Number(size) : undefined });
    if (files.length > MAX_FILES) throw new Error("The language snapshot contains too many files.");
  }
  return files;
}

function usablePath(path: string): boolean {
  return path.length > 0 && !/[\\:\u0000]/u.test(path) && path.split("/").every((part) => (
    part && part !== "." && part !== ".." && part.toLowerCase() !== ".git" &&
    (process.platform !== "win32" || !/[. ]$/u.test(part))
  ));
}
