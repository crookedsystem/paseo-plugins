import assert from "node:assert/strict";
import { test } from "node:test";
import type { execCommand } from "@getpaseo/plugin/server";
import { readGitHubThreads } from "../server/github-threads";
import { githubFeedback } from "../shared/github-feedback";
import type { GitHubReviewDetails } from "../shared/github-review";

const head = "a".repeat(40);
const base = "b".repeat(40);
const comparisonBase = "c".repeat(40);
const review: GitHubReviewDetails = {
  repository: "owner/project", number: 12, url: "https://github.com/owner/project/pull/12",
  title: "Refactor", author: "octocat", state: "OPEN", draft: false, baseRef: "main",
  headSha: head, baseSha: base, comparisonBaseSha: comparisonBase, worktree: "/isolated/review",
  files: [{ path: "current.txt", previousPath: "old.txt", status: "renamed", additions: 3, deletions: 1, binary: false }],
};
const timestamp = "2026-12-14T12:00:00Z";
const comment = {
  id: 100, path: "current.txt", body: "Question", user: { login: "reader" }, created_at: timestamp,
  html_url: review.url + "#discussion_r100", commit_id: head, start_line: 3, start_side: "LEFT",
  line: 4, side: "LEFT", subject_type: "line",
};

test("groups replies across pages and preserves a verified multiline rename anchor", async () => {
  const run: typeof execCommand = async (command, args, options) => {
    assert.equal(command, "gh");
    assert.equal(options?.cwd, review.worktree);
    assert.equal(args.includes("--method"), false);
    const endpoint = args.at(-1)!;
    const response = endpoint.endsWith("/comments?per_page=100") ? [
      [comment, { ...comment, id: 101, line: null, commit_id: "d".repeat(40), body: "Outdated but readable" }],
      [{ ...comment, id: 102, in_reply_to_id: 100, body: "A reply" }],
    ] : endpoint.endsWith("/reviews?per_page=100") ? [
      [{ id: 9, body: "Looks good\n<!-- metadata -->", html_url: review.url + "#review9",
        user: null, commit_id: head, submitted_at: timestamp, state: "APPROVED" }],
      [{ id: 10, body: "Unsubmitted GitHub draft", html_url: review.url, user: null, state: "PENDING" }],
    ] : { head: { sha: head }, base: { sha: base } };
    return { stdout: JSON.stringify(response), stderr: "" };
  };
  const feedback = githubFeedback.parse(await readGitHubThreads(review, run));
  assert.deepEqual(feedback.threads[0].anchor, {
    path: "old.txt", side: "old", startLine: 3, endLine: 4, revision: comparisonBase,
  });
  assert.deepEqual(feedback.threads[0].comments.map((entry) => entry.body), ["Question", "A reply"]);
  assert.equal(feedback.threads[1].anchor, null);
  assert.equal(feedback.threads[1].outdated, true);
  assert.equal(feedback.threads[1].comments[0].body, "Outdated but readable");
  assert.equal(feedback.reviews.length, 1);
  assert.equal(feedback.reviews[0].body, "Looks good");
  assert.equal(feedback.reviews[0].submittedAt, timestamp);
  assert.equal(feedback.reviews[0].state, "APPROVED");
});

test("a moved remote head keeps thread text but removes unsafe line jumps", async () => {
  const run: typeof execCommand = async (_, args) => ({
    stdout: JSON.stringify(args.at(-1)?.includes("/comments") ? [[comment]]
      : args.at(-1)?.includes("/reviews") ? [[]] : { head: { sha: "d".repeat(40) }, base: { sha: base } }),
    stderr: "",
  });
  const feedback = await readGitHubThreads(review, run);
  assert.equal(feedback.threads[0].anchor, null);
  assert.equal(feedback.threads[0].comments[0].body, "Question");
});

test("read failures are distinct from empty pages and do not reveal host errors", async () => {
  const empty: typeof execCommand = async (_, args) => ({
    stdout: JSON.stringify(args.includes("--paginate") ? [[]] : { head: { sha: head }, base: { sha: base } }),
    stderr: "",
  });
  assert.deepEqual(await readGitHubThreads(review, empty), { threads: [], reviews: [] });
  await assert.rejects(readGitHubThreads(review, async () => { throw new Error("token text, HTTP 401"); }),
    (error) => error instanceof Error && /Sign in/.test(error.message) && !error.message.includes("token text"));
});
