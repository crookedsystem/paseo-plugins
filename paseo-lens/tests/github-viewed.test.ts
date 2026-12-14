import assert from "node:assert/strict";
import { test } from "node:test";
import type { execCommand } from "@getpaseo/plugin/server";
import { readGitHubViewed, setGitHubViewed } from "../server/github-viewed";
import { githubViewedSnapshot } from "../shared/github-viewed";
import type { GitHubReviewDetails } from "../shared/github-review";

const head = "a".repeat(40);
const base = "b".repeat(40);
const review: GitHubReviewDetails = {
  repository: "owner/project", number: 42, url: "https://github.com/owner/project/pull/42",
  title: "Review files", author: "owner", state: "OPEN", draft: false, baseRef: "main",
  headSha: head, baseSha: base, comparisonBaseSha: base, worktree: "/isolated/review",
  files: [
    { path: "@source.txt", status: "modified", additions: 1, deletions: 0, binary: false },
    { path: "second.txt", status: "modified", additions: 2, deletions: 1, binary: false },
  ],
};
const change = { accountId: "user-1", headSha: head, path: "@source.txt", viewed: true };

function github() {
  const state = {
    account: "user-1", secondPageAccount: "user-1", head,
    first: "DISMISSED", second: "VIEWED", ignoreMutation: false, requests: [] as string[],
  };
  const ok = (data: unknown) => ({ stdout: JSON.stringify({ data }), stderr: "" });
  const run: typeof execCommand = async (command, args, options) => {
    assert.equal(command, "gh");
    assert.equal(options?.cwd, review.worktree);
    if (args[0] === "auth") return { stdout: "fixture-credential\n", stderr: "" };
    assert.deepEqual(args.slice(0, 4), ["api", "--hostname", "github.com", "graphql"]);
    const refs = { id: "PR_node_identifier", headRefOid: state.head, baseRefOid: base };
    if (args.some((arg) => arg.includes("mutation PaseoLensSetViewed"))) {
      assert.equal(options?.env?.GH_TOKEN, "fixture-credential");
      assert.ok(args.includes("id=PR_node_identifier"));
      assert.deepEqual(args.slice(-2), ["-f", "path=@source.txt"]);
      const viewed = args.some((arg) => /result: markFileAsViewed\(/.test(arg));
      state.requests.push(viewed ? "mark" : "unmark");
      if (!state.ignoreMutation) state.first = viewed ? "VIEWED" : "UNVIEWED";
      return ok({ result: { pullRequest: refs } });
    }
    assert.ok(args.includes("owner=owner"));
    assert.ok(args.includes("number=42"));
    const second = args.includes("cursor=next");
    return ok({
      viewer: { id: second ? state.secondPageAccount : state.account, login: "reviewer" },
      repository: {
        pullRequest: {
          ...refs,
          files: second
            ? { nodes: [{ path: "second.txt", viewerViewedState: state.second }], pageInfo: { hasNextPage: false, endCursor: null } }
            : { nodes: [{ path: "@source.txt", viewerViewedState: state.first }], pageInfo: { hasNextPage: true, endCursor: "next" } },
        },
      },
    });
  };
  return { state, run };
}

test("reads account-scoped Viewed across pages and observes GitHub-side changes", async () => {
  const { state, run } = github();
  const before = githubViewedSnapshot.parse(await readGitHubViewed(review, run));
  assert.equal(before.account, "reviewer");
  assert.equal(before.accountId, "user-1");
  assert.equal(before.headSha, head);
  assert.deepEqual(before.files, [
    { path: "@source.txt", state: "DISMISSED" }, { path: "second.txt", state: "VIEWED" },
  ]);
  state.first = "VIEWED";
  state.second = "UNVIEWED";
  const after = await readGitHubViewed(review, run);
  assert.deepEqual(after.files.map((file) => file.state), ["VIEWED", "UNVIEWED"]);
  assert.deepEqual(state.requests, []);
});

test("verifies both mark and unmark and skips an already-updated file", async () => {
  const { state, run } = github();
  const marked = await setGitHubViewed(review, change, run);
  assert.equal(marked.files[0].state, "VIEWED");
  await setGitHubViewed(review, change, run);
  const unmarked = await setGitHubViewed(review, { ...change, viewed: false }, run);
  assert.equal(unmarked.files[0].state, "UNVIEWED");
  assert.deepEqual(state.requests, ["mark", "unmark"]);
});

test("rejects mismatched accounts, moved revisions, and missing paths before changing Viewed", async () => {
  const { state, run } = github();
  await assert.rejects(setGitHubViewed(review, { ...change, accountId: "another-user" }, run), /account changed/);
  await assert.rejects(setGitHubViewed(review, { ...change, path: "other.txt" }, run), /no longer lists/);
  state.head = "d".repeat(40);
  await assert.rejects(setGitHubViewed(review, change, run), /revision changed/);
  assert.deepEqual(state.requests, []);
  state.head = head;
  state.secondPageAccount = "other";
  await assert.rejects(readGitHubViewed(review, run), /account changed/);
});

test("reports a remote mutation that did not retain the requested change", async () => {
  const { state, run } = github();
  state.ignoreMutation = true;
  await assert.rejects(setGitHubViewed(review, change, run), /did not retain/);
  assert.deepEqual(state.requests, ["mark"]);
});
