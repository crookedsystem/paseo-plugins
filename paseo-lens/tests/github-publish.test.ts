import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { execCommand } from "@getpaseo/plugin/server";
import { publishGitHubReview, readGitHubPublishAccess } from "../server/github-publish";
import { githubPublishReceipt, type GitHubPublishInput } from "../shared/github-publish";
import type { GitHubReviewDetails } from "../shared/github-review";

const head = "a".repeat(40);
const base = "b".repeat(40);
const mergeBase = "c".repeat(40);
const review: GitHubReviewDetails = {
  repository: "owner/project", number: 13, url: "https://github.com/owner/project/pull/13",
  title: "Change", author: "owner", state: "OPEN", draft: false, baseRef: "main", headSha: head,
  baseSha: base, comparisonBaseSha: mergeBase, worktree: "/isolated/review",
  files: [{ path: "src/code.ts", previousPath: "src/old.ts", status: "renamed", binary: false, additions: 3, deletions: 3 }],
};
const comment = {
  id: "draft-1", path: "src/old.ts", revision: mergeBase, side: "old" as const,
  startLine: 5, endLine: 7, body: "Check this old range.",
};

function request(overrides: Partial<GitHubPublishInput> = {}): GitHubPublishInput {
  return { requestId: randomUUID(), account: "reviewer", headSha: head, decision: "COMMENT", body: "Summary", comments: [], ...overrides };
}

function fixture(t: TestContext) {
  const journal = mkdtempSync(join(tmpdir(), "lens-publish-test-"));
  t.after(() => rmSync(journal, { recursive: true, force: true }));
  const remote: Array<{ id: number; html_url: string; user: { login: string }; submitted_at: string; state: string; body: string }> = [];
  const requests: Array<Record<string, unknown>> = [];
  const options = { viewer: "reviewer", head, failure: "", saveOnUncertain: true };
  const run: typeof execCommand = async (command, args, opts) => {
    assert.equal(opts?.cwd, review.worktree);
    if (command === "git") {
      assert.deepEqual(args.slice(7), [mergeBase, head, "--", "src/code.ts", "src/old.ts"]);
      return { stdout: "@@ -5,4 +5,3 @@\n-old\n new\n-old\n-old\n+new\n+new\n", stderr: "" };
    }
    assert.equal(command, "gh");
    assert.equal(opts?.env?.GH_PROMPT_DISABLED, "1");
    if (args[0] === "auth") return { stdout: "fixture-credential\n", stderr: "" };
    if (args.includes("--method")) {
      assert.equal(opts?.env?.GH_TOKEN, "fixture-credential");
      assert.equal(args[args.indexOf("--method") + 1], "POST");
      const payload = JSON.parse(readFileSync(args[args.indexOf("--input") + 1], "utf8")) as Record<string, unknown>;
      requests.push(payload);
      const id = 200 + remote.length;
      const state = payload.event === "APPROVE" ? "APPROVED" : payload.event === "REQUEST_CHANGES" ? "CHANGES_REQUESTED" : "COMMENTED";
      const submitted = { id, html_url: `${review.url}#pullrequestreview-${id}`, user: { login: options.viewer },
        submitted_at: "2026-12-14T12:00:00Z", state, body: String(payload.body) };
      if (!options.failure || options.saveOnUncertain) remote.push(submitted);
      if (options.failure) throw new Error(options.failure);
      return { stdout: JSON.stringify(submitted), stderr: "" };
    }
    const endpoint = args.at(-1);
    const response = endpoint === "user" ? { login: options.viewer } : endpoint?.includes("/reviews") ? [remote]
      : { state: "open", draft: false, user: { login: "owner" }, head: { sha: options.head }, base: { sha: base } };
    return { stdout: JSON.stringify(response), stderr: "" };
  };
  return { send: (input: GitHubPublishInput) => publishGitHubReview(review, input, run, journal), requests, options, run };
}

test("submits one review with a pinned commit, preserves multiline sides, and reconciles retries", async (t) => {
  const { send, requests } = fixture(t);
  const input = request({ comments: [comment] });
  const submitted = githubPublishReceipt.parse(await send(input));
  assert.equal(submitted.state, "COMMENTED");
  assert.deepEqual(submitted.commentIds, ["draft-1"]);
  assert.deepEqual(requests[0].comments, [{
    path: "src/code.ts", body: comment.body, side: "LEFT", line: 7, start_line: 5, start_side: "LEFT",
  }]);
  assert.equal(requests[0].commit_id, head);
  assert.match(String(requests[0].body), /^Summary\n\n<!-- paseo-lens-review:/);
  assert.deepEqual(await send(input), submitted);
  await assert.rejects(send({ ...input, body: "Changed" }), /belongs to different review content/);
  assert.equal(requests.length, 1);
});

test("allows empty approval but requires a request-changes reason and confirms all decisions", async (t) => {
  const { send, requests, run, options } = fixture(t);
  const approved = await send(request({ decision: "APPROVE", body: "" }));
  assert.equal(approved.state, "APPROVED");
  assert.deepEqual(requests[0].comments, []);
  await assert.rejects(send(request({ decision: "REQUEST_CHANGES", body: "  " })), /reason/);
  const changes = await send(request({ decision: "REQUEST_CHANGES", body: "Update the test." }));
  assert.equal(changes.state, "CHANGES_REQUESTED");
  options.viewer = "owner";
  const access = await readGitHubPublishAccess(review, run);
  assert.equal(access.canComment, true);
  assert.equal(access.canApprove, false);
  assert.equal(access.canRequestChanges, false);
  assert.equal(requests.length, 2);
});

test("refuses stale revisions, changed accounts, and local-only anchors before posting", async (t) => {
  const { send, requests, options } = fixture(t);
  options.head = "d".repeat(40);
  await assert.rejects(send(request()), /revision changed/);
  options.head = head;
  await assert.rejects(send(request({ account: "different" })), /account on the host changed/);
  await assert.rejects(send(request({ comments: [{ ...comment, endLine: 9 }] })), /outside the pinned/);
  await assert.rejects(send(request({ comments: [{ ...comment, path: "unchanged.txt" }] })), /outside the pinned/);
  assert.equal(requests.length, 0);
});

test("an uncertain network response never triggers a second write for the same attempt", async (t) => {
  const { send, requests, options } = fixture(t);
  options.failure = "Network response timeout contains sensitive text";
  const confirmed = await send(request());
  assert.equal(confirmed.state, "COMMENTED");
  options.saveOnUncertain = false;
  const pending = request();
  await assert.rejects(send(pending), /did not confirm submission/);
  await assert.rejects(send(pending), /is unconfirmed/);
  assert.equal(requests.length, 2);
});

test("a rejected submission can be retried after GitHub permissions recover", async (t) => {
  const { send, requests, options } = fixture(t);
  options.failure = "HTTP 403: secret token";
  options.saveOnUncertain = false;
  const denied = request();
  await assert.rejects(send(denied), (error) => error instanceof Error &&
    /cannot access/.test(error.message) && !error.message.includes("secret"));
  options.failure = "";
  assert.equal((await send(denied)).state, "COMMENTED");
  assert.equal(requests.length, 2);
});
