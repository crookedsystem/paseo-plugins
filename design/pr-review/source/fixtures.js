const commits = [
  { sha: "63a5d41", title: "Document retry context behavior", author: "Alex Morgan", initials: "AM", tone: "blue", date: "Today, 10:42 AM", files: ["docs/retry.md", "src/transport/index.ts"] },
  { sha: "1e9f2bc", title: "Cover trace propagation across attempts", author: "Alex Morgan", initials: "AM", tone: "blue", date: "Today, 9:18 AM", files: ["tests/retry.test.ts", "tests/context.test.ts"] },
  { sha: "a72c1e9", title: "Preserve request context across retries", author: "Alex Morgan", initials: "AM", tone: "blue", date: "Yesterday, 4:36 PM", files: ["src/transport/retry.ts", "src/transport/context.ts", "src/transport/backoff.ts"] },
  { sha: "9b37ec0", title: "Add transport retry helpers", author: "Jordan Lee", initials: "JL", tone: "purple", date: "Dec 8, 2:10 PM", files: ["src/transport/retry.ts", "src/transport/backoff.ts"] },
  { sha: "0f72bb6", title: "Initialize the transport layer", author: "Sam Rivera", initials: "SR", tone: "amber", date: "Dec 3, 11:27 AM", files: ["src/transport/retry.ts", "src/transport/context.ts", "src/transport/index.ts"] },
];

function makeFile(path, previous, latest, commit, status = "M") {
  const split = (text) => text ? text.trimEnd().split("\n") : [];
  return { path, name: path.split("/").at(-1), before: split(previous), after: split(latest), commit, status };
}

function revised(source, replacements) {
  return replacements.reduce((result, [oldText, newText]) => result.replace(oldText, newText), source);
}

const retry = `import { withRequestContext } from "./context";
import { getDelay, sleep } from "./backoff";

import type { RequestContext } from "./context";

export interface RetryOptions {
  maxAttempts: number;
  baseDelay: number;
  signal?: AbortSignal;
}

const DEFAULT_ATTEMPTS = 3;

type Operation<T> = (attempt: number) => Promise<T>;

export async function retry<T>(
  operation: Operation<T>,
  ctx: RequestContext,
  options: Partial<RetryOptions> = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_ATTEMPTS;
  const baseDelay = options.baseDelay ?? 120;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (options.signal?.aborted) throw options.signal.reason;

    try {
      return await withRequestContext(ctx, () => operation(attempt));
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === maxAttempts - 1) throw error;
    }

    const delay = getDelay(attempt, baseDelay);
    await sleep(delay, options.signal);
  }

  throw lastError;
}

export function isRetryable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return ["TimeoutError", "NetworkError"].includes(error.name);
}

export class DefaultRetryOptions implements RetryOptions {
  readonly maxAttempts = DEFAULT_ATTEMPTS;
  readonly baseDelay = 120;
}

export interface RetryPolicy {
  canRetry(error: unknown): boolean;
}

export class NetworkRetryPolicy implements RetryPolicy {
  canRetry(error: unknown): boolean {
    return error instanceof Error && error.name === "NetworkError";
  }
}

export class TimeoutRetryPolicy extends NetworkRetryPolicy {
  override canRetry(error: unknown): boolean {
    return super.canRetry(error) || (error instanceof Error && error.name === "TimeoutError");
  }
}
`;

const contextBefore = `import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestContext {
  requestId: string;
  traceId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function readRequestContext() {
  return storage.getStore();
}
`;
const contextAfter = contextBefore + `
export function withRequestContext<T>(
  context: RequestContext,
  run: () => T,
): T {
  return storage.run(context, run);
}
`;
const backoff = `export function getDelay(attempt: number, baseDelay: number) {
  return Math.min(baseDelay * 2 ** attempt, 3_000);
}

export function sleep(delay: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, delay);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}
`;

const files = [
  makeFile("src/transport/retry.ts", revised(retry, [
    ['import { withRequestContext } from "./context";\n', ""],
    ['import type { RequestContext } from "./context";\n\n', ""],
    ['  ctx: RequestContext,\n', ""],
    ['      return await withRequestContext(ctx, () => operation(attempt));', '      return await operation(attempt);'],
    ['      if (!isRetryable(error) || attempt === maxAttempts - 1) throw error;', '      if (!isRetryable(error)) throw error;'],
    ['    const delay = getDelay(attempt, baseDelay);\n    await sleep(delay, options.signal);', '    await sleep(getDelay(attempt, baseDelay));'],
  ]), retry, "a72c1e9"),
  makeFile("src/transport/context.ts", contextBefore, contextAfter, "a72c1e9"),
  makeFile("src/transport/backoff.ts", backoff.replace("const timer = setTimeout(resolve, delay);\n    signal?.addEventListener(\"abort\", () => {\n      clearTimeout(timer);\n      reject(signal.reason);\n    }, { once: true });", "setTimeout(resolve, delay);")
    .replace("signal?: AbortSignal", "").replace("delay: number, )", "delay: number)").replace("(resolve, reject)", "(resolve)"), backoff, "a72c1e9"),
  makeFile("src/transport/index.ts", 'export { retry } from "./retry";', 'export { retry } from "./retry";\nexport { readRequestContext } from "./context";\nexport type { RequestContext } from "./context";', "63a5d41"),
  makeFile("tests/retry.test.ts", "", `import { describe, expect, it } from "vitest";
import { retry } from "../src/transport/retry";
import { readRequestContext } from "../src/transport/context";

describe("retry", () => {
  it("retains the trace ID on the next attempt", async () => {
    const context = { requestId: "req-01", traceId: "trace-08" };
    const receive = async (attempt: number) => {
      if (!attempt) throw new DOMException("Timed out", "TimeoutError");
      return readRequestContext()?.traceId;
    };

    const traceId = await retry(receive, context, { baseDelay: 1 });

    expect(traceId).toBe("trace-08");
  });
});`, "1e9f2bc", "A"),
  makeFile("tests/context.test.ts", "", `import { expect, it } from "vitest";
import { readRequestContext, withRequestContext } from "../src/transport/context";

it("exposes the active request context", () => {
  const context = { requestId: "req-02", traceId: "trace-04" };
  withRequestContext(context, () => {
    expect(readRequestContext()).toEqual(context);
  });
});`, "1e9f2bc", "A"),
  makeFile("docs/retry.md", "# Retries\n\nThe transport retries temporary network errors.", "# Retries\n\nThe transport retries temporary network errors.\n\nPass the original request context to keep the request ID and trace ID stable across attempts.\nCancellation stops the retry delay and prevents further attempts.", "63a5d41"),
];

const dateFile = makeFile("src/telemetry/format.ts", 'export function formatTimestamp(value: Date, timeZone?: string) {\n  return value.toLocaleString(undefined, { timeZone });\n}', 'export function formatTimestamp(value: Date, timeZone?: string) {\n  return value.toISOString();\n}', "501bdf8");

export const pulls = {
  142: { id: 142, title: "Preserve request context across retries", author: "Alex Morgan", branch: "fix/retry-context", base: "main", head: "63a5d41", initialPath: files[0].path, files, commits, firstSeen: ["src/transport/index.ts", "docs/retry.md"] },
  137: { id: 137, title: "Normalize telemetry timestamps", author: "Jordan Lee", branch: "fix/telemetry-time", base: "main", head: "501bdf8", initialPath: dateFile.path, files: [dateFile], firstSeen: [], commits: [{ sha: "501bdf8", title: "Format event times as UTC", author: "Jordan Lee", initials: "JL", tone: "purple", date: "Yesterday, 2:32 PM", files: [dateFile.path] }] },
};

export const symbolNames = ["RetryOptions", "withRequestContext", "readRequestContext", "getDelay", "sleep", "isRetryable", "retry", "formatTimestamp"];
export const seedThreads = [{
  id: "sample-thread", path: files[0].path, line: 29, side: "RIGHT", author: "Jordan Lee", initials: "JL", tone: "purple", date: "Yesterday",
  body: "Can we cover the case where the second attempt keeps the original trace ID?", origin: "github",
}];
export const seedNotes = [{
  id: "sample-note", path: files[0].path, line: 35, side: "RIGHT", author: "You", initials: "Y", tone: "mint", date: "Today",
  body: "Check that aborting during backoff stops the next attempt.", origin: "local",
}];

export function getDiff(before, after) {
  const matches = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
  for (let oldIndex = before.length - 1; oldIndex >= 0; oldIndex--) {
    for (let newIndex = after.length - 1; newIndex >= 0; newIndex--) {
      matches[oldIndex][newIndex] = before[oldIndex] === after[newIndex]
        ? 1 + matches[oldIndex + 1][newIndex + 1]
        : Math.max(matches[oldIndex + 1][newIndex], matches[oldIndex][newIndex + 1]);
    }
  }
  const rows = [];
  let oldIndex = 0;
  let newIndex = 0;
  while (oldIndex < before.length || newIndex < after.length) {
    if (oldIndex < before.length && newIndex < after.length && before[oldIndex] === after[newIndex]) {
      rows.push({ kind: "context", text: before[oldIndex], old: ++oldIndex, new: ++newIndex });
    } else if (oldIndex < before.length && (newIndex === after.length || matches[oldIndex + 1][newIndex] >= matches[oldIndex][newIndex + 1])) {
      rows.push({ kind: "del", text: before[oldIndex], old: ++oldIndex, new: null });
    } else {
      rows.push({ kind: "add", text: after[newIndex], old: null, new: ++newIndex });
    }
  }
  const chunks = [];
  rows.forEach((row, index) => {
    if (row.kind === "context") return;
    const start = Math.max(0, index - 3);
    const end = Math.min(rows.length, index + 4);
    const last = chunks.at(-1);
    if (last && last.end >= start) last.end = end;
    else chunks.push({ start, end });
  });
  return { rows, chunks, additions: rows.filter((row) => row.kind === "add").length, deletions: rows.filter((row) => row.kind === "del").length };
}

for (const pull of Object.values(pulls)) {
  pull.files.forEach((file) => { file.diff = getDiff(file.before, file.after); });
}
