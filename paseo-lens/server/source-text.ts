import type { SourceLocation, SourceText } from "../shared/source-text";
import { captureLocalReview, type LocalReviewCapture } from "./local-review";
import { isGitObjectId, isRepositoryPath, reviewGit, type ReviewGit } from "./review-git";

const MAX_LOCAL_CAPTURES = 8;
const MAX_SOURCE_BYTES = 1024 * 1024;
const SNAPSHOT_MISSING = "This worktree snapshot is no longer available. Refresh the review to open source.";
const SOURCE_MISSING = "Source is unavailable at the selected revision.";

interface LocalCaptureEntry {
  capture: LocalReviewCapture;
  readers: number;
  evicted: boolean;
}

const captures = new Map<string, LocalCaptureEntry>();

export async function captureLocalSource(workspaceId: string, workspaceDirectory: string) {
  const capture = await captureLocalReview(workspaceDirectory);
  const key = snapshotKey(workspaceId, capture.snapshot.fingerprint);
  const existing = captures.get(key);
  captures.delete(key);
  captures.set(key, existing ?? { capture, readers: 0, evicted: false });
  if (existing) await capture.dispose();

  if (captures.size > MAX_LOCAL_CAPTURES) {
    const oldest = captures.entries().next().value;
    if (oldest) {
      const [oldestKey, entry] = oldest;
      captures.delete(oldestKey);
      await evict(entry);
    }
  }
  return capture.snapshot;
}

export async function disposeLocalSources(): Promise<void> {
  const entries = [...captures.values()];
  captures.clear();
  await Promise.all(entries.map(evict));
}

export async function withLocalSourceCapture<T>(
  workspaceId: string,
  fingerprint: string,
  read: (capture: LocalReviewCapture) => Promise<T>,
): Promise<T | undefined> {
  const key = snapshotKey(workspaceId, fingerprint);
  const entry = captures.get(key);
  if (!entry) return undefined;
  captures.delete(key);
  captures.set(key, entry);
  entry.readers += 1;
  try {
    return await read(entry.capture);
  } finally {
    entry.readers -= 1;
    if (entry.evicted && entry.readers === 0) await entry.capture.dispose();
  }
}

export async function readLocalSource(
  workspaceId: string, fingerprint: string, location: SourceLocation,
): Promise<SourceText> {
  const result = await withLocalSourceCapture(workspaceId, fingerprint, async ({ snapshot, git }) => {
    const file = snapshot.files.find(({ path }) => path === location.path);
    if (!file) {
      if (!isRepositoryPath(location.path)) return unavailable(SOURCE_MISSING);
      const base = location.side === "old" ? snapshot.head : "";
      const revision = base || snapshot.fingerprint;
      return readSource(git, `${base}:${location.path}`, revision, location);
    }
    if (file.binary) return unavailable("Binary files do not have a source view.");
    const oid = location.side === "old" ? file.beforeOid : file.afterOid;
    const path = (location.side === "old" && file.previousPath) || file.path;
    const revision = location.side === "old" ? snapshot.head : snapshot.fingerprint;
    return oid ? readSource(git, oid, revision, { ...location, path }) : unavailable(SOURCE_MISSING);
  });
  return result ?? unavailable(SNAPSHOT_MISSING);
}

export function readGitHubSource(
  review: { worktree: string; comparisonBaseSha: string; headSha: string },
  location: SourceLocation,
): Promise<SourceText> {
  const revision = location.side === "old" ? review.comparisonBaseSha : review.headSha;
  return readRevisionSource(review.worktree, revision, location);
}

export async function readRevisionSource(
  workspaceDirectory: string, revision: string, location: SourceLocation,
): Promise<SourceText> {
  const path = location.path;
  if (!isGitObjectId(revision) || !isRepositoryPath(path)) return unavailable(SOURCE_MISSING);
  return readSource(reviewGit(workspaceDirectory), `${revision}:${path}`, revision, location);
}

function snapshotKey(workspaceId: string, fingerprint: string): string {
  return JSON.stringify([workspaceId, fingerprint]);
}

async function evict(entry: LocalCaptureEntry): Promise<void> {
  entry.evicted = true;
  if (entry.readers === 0) await entry.capture.dispose();
}

async function readSource(
  git: ReviewGit, object: string, revision: string, { path, line, column }: SourceLocation,
): Promise<SourceText> {
  let text: string;
  try {
    const bytes = Number(await git(["cat-file", "-s", object]));
    if (bytes > MAX_SOURCE_BYTES) return unavailable("This file is too large for the source view.");
    const raw = await git(["cat-file", "blob", object], { encoding: "latin1", maxBuffer: MAX_SOURCE_BYTES });
    if (raw.includes("\0")) return unavailable("Binary files do not have a source view.");
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(raw, "latin1"));
  } catch {
    return unavailable(SOURCE_MISSING);
  }

  const lines = text.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const selected = lines[line - 1]?.replace(/\r$/, "");
  if (selected === undefined || column < 1 || column > selected.length + 1) {
    return unavailable("This position is unavailable at the selected revision.");
  }
  return { kind: "text", path, revision, line, column, text };
}

function unavailable(message: string): SourceText {
  return { kind: "unavailable", message };
}
