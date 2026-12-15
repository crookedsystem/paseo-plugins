import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import type { languageCommand } from "../shared/language-rpc";
import { findValueFlow } from "./value-flow";
import { findTestRelationships } from "./test-relationships";
import { readCommitReview } from "./history";
import { LanguageServerPool, lspUriToPath } from "./language-server";
import { targetLanguage } from "./language-server/targets";
import { LanguageTargetStore, type LanguageRootInput } from "./language-target";
import type { PinnedReview } from "./pinned-review";
import { reviewGit } from "./review-git";
import { readLocalSource, readRevisionSource, withLocalSourceCapture } from "./source-text";

type Request = RpcInput<typeof languageCommand>;
type Response = RpcOutput<typeof languageCommand>;
const stale = {
  status: "stale",
  message: "The selected source is unavailable. Choose Current in History and refresh the review to try the latest snapshot.",
} as const;
const notIndexed = {
  status: "unavailable",
  message: "This revision could not be indexed. Try Current in History, then refresh the review. For a large repository, try a smaller Git workspace.",
} as const;

export class ReviewLanguage {
  private readonly pool = new LanguageServerPool();
  private readonly roots = new LanguageTargetStore();

  async query(request: Request, review: PinnedReview): Promise<Response> {
    const location = request.location;
    const position = { line: location.line - 1, character: location.column - 1 };
    const workspaceId = request.workspaceId;
    const repository = review.kind === "github" ? review.pullRequest.repository : review.directory;
    const query = async (source: LanguageRootInput): Promise<Response> => {
      if (!targetLanguage(source.path)) {
        return { status: "unsupported", message: "Select a TypeScript or JavaScript file for language analysis." };
      }
      const response = await this.roots.withTarget(source, async (target): Promise<Response> => {
        if (request.method === "relatedTests" || request.method === "testSubject") {
          const analysis = await findTestRelationships(target, position, request.method === "relatedTests" ? "tests" : "subject");
          if (analysis.status !== "ready") return analysis;
          const value = z.json().parse({ results: analysis.results, limitation: analysis.limitation });
          return { status: "ready", features: ["relatedTests", "testSubject"], value };
        }
        if (request.method === "valueToHere" || request.method === "valueFromHere") {
          const flow = await findValueFlow(target, position, request.method === "valueToHere" ? "to" : "from");
          if (flow.status !== "ready") return flow;
          const value = z.json().parse({ results: flow.results, limitation: flow.limitation });
          return { status: "ready", features: ["valueToHere", "valueFromHere"], value };
        }
        const result = request.method
          ? await this.pool.request(target, {
            method: request.method, position, itemId: request.itemId,
            query: request.query, range: request.range,
          })
          : await this.pool.status(target);
        if (result.status !== "ready" || !("value" in result)) return result;
        const annotation = request.method === "semanticTokens" || request.method === "codeLenses";
        const value = await sanitizeValue(target.root, result.value, 0, annotation);
        const output = request.method === "references" && Array.isArray(value)
          ? await referenceDetails(target.root, value) : value;
        const parsed = z.json().safeParse(output);
        return { ...result, value: parsed.success ? parsed.data : null };
      });
      return response ?? notIndexed;
    };

    if (request.commit) {
      const commit = await readCommitReview(review.directory, review.revision, request.commit);
      const before = commit.files.find((file) => file.path === location.path)?.previousPath;
      const path = location.side === "old" && before ? before : location.path;
      const revision = location.side === "old" ? commit.commit.parent : commit.commit.sha;
      if (!revision) return stale;
      const text = await readRevisionSource(review.directory, revision, { ...location, path });
      if (text.kind !== "text") return stale;
      return await query({ workspaceId, repository, revision, path, text: text.text,
        source: { kind: "tree", tree: revision, git: reviewGit(review.directory) } });
    }

    if (review.kind === "local") {
      const text = await readLocalSource(workspaceId, review.snapshot, location);
      if (text.kind !== "text") return stale;
      const result = await withLocalSourceCapture(workspaceId, review.snapshot, (capture) =>
        query({
          workspaceId, repository, revision: text.revision, path: text.path, text: text.text,
          source: location.side === "old"
            ? { kind: "tree", tree: capture.snapshot.head, git: capture.git }
            : { kind: "index", git: capture.git },
        }));
      return result ?? stale;
    }

    const pullRequest = review.pullRequest;
    const before = pullRequest.files.find((file) => file.path === location.path)?.previousPath;
    const path = location.side === "old" && before ? before : location.path;
    const revision = location.side === "old" ? pullRequest.comparisonBaseSha : review.revision;
    const text = await readRevisionSource(review.directory, revision, { ...location, path });
    if (text.kind !== "text") return stale;
    return await query({ workspaceId, repository, revision, path, text: text.text,
      source: { kind: "tree", tree: revision, git: reviewGit(review.directory) } });
  }

  async close(): Promise<void> {
    await this.pool.close();
    await this.roots.close();
  }
}

async function sanitizeValue(root: string, value: unknown, depth = 0, readOnlyAnnotation = false): Promise<unknown> {
  if (depth > 24) return null;
  if (typeof value === "string") return value.replaceAll(root, ".");
  if (Array.isArray(value)) {
    const items = await Promise.all(value.slice(0, 100000).map((item) => sanitizeValue(root, item, depth + 1, readOnlyAnnotation)));
    return items.filter((item) => item !== undefined);
  }
  if (typeof value !== "object" || !value) return value;
  const entries: [string, unknown][] = [];
  for (const [key, item] of Object.entries(value)) {
    if (["textEdit", "textEdits", "additionalTextEdits"].includes(key)) continue;
    if (key === "command") {
      const label = z.object({ title: z.string() }).safeParse(item);
      if (readOnlyAnnotation && label.success) entries.push([key, { title: label.data.title }]);
      continue;
    }
    if (key === "data" && !readOnlyAnnotation) continue;
    if (key === "uri" || key === "targetUri") {
      const scoped = typeof item === "string" ? await lspUriToPath(root, item) : null;
      if (!scoped) return undefined;
      entries.push([key, scoped]);
    } else {
      const sanitized = await sanitizeValue(root, item, depth + 1, readOnlyAnnotation);
      if (sanitized !== undefined) entries.push([key, sanitized]);
    }
  }
  return Object.fromEntries(entries);
}

async function referenceDetails(root: string, value: unknown[]) {
  const files = new Map<string, Promise<string[]>>();
  return Promise.all(value.slice(0, 200).map(async (item) => {
    const location = z.object({
      uri: z.string(), range: z.object({ start: z.object({ line: z.number().int().nonnegative() }).passthrough() }).passthrough(),
    }).passthrough().safeParse(item);
    if (!location.success) return item;
    const path = location.data.uri;
    if (!files.has(path)) files.set(path, readFile(join(root, path), "utf8").then((text) => text.split("\n"), () => []));
    const lines = await files.get(path);
    return { ...location.data, preview: lines?.[location.data.range.start.line]?.trim().slice(0, 200) };
  }));
}
