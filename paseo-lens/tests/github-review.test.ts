import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { execCommand } from "@getpaseo/plugin/server";
import { disposeGitHubReviews, readGitHubReview, resolvePinnedGitHubReview } from "../server/github-review";
import { githubReviewDetails, githubReviewTarget } from "../shared/github-review";

test("only full GitHub PR URLs and safe positive PR numbers are accepted", () => {
  for (const valid of [" 42 ", "https://github.com/owner/repo/pull/42/"]) {
    assert.equal(githubReviewTarget.safeParse(valid).success, true);
  }
  for (const invalid of [
    "0", "01", "9007199254740992", "--help", "https://github.com.evil.test/owner/repo/pull/42",
    "https://github.com/owner/repo/issues/42", "https://github.com/owner/../pull/42",
    "https://github.com/owner/repo/pull/42?token=private",
  ]) {
    assert.equal(githubReviewTarget.safeParse(invalid).success, false);
  }
});

test("PR snapshots are isolated, use the merge base, and retain the selected revision until refreshed", async (t) => {
  const fixture = mkdtempSync(join(tmpdir(), "paseo-lens-github-test-"));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const source = join(fixture, "source");
  const workspace = join(fixture, "workspace");
  mkdirSync(source);
  mkdirSync(workspace);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const commit = (cwd: string, message: string) => {
    git(cwd, "add", "-A");
    git(cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", message);
    return git(cwd, "rev-parse", "HEAD");
  };

  git(source, "init", "-q", "-b", "main");
  writeFileSync(join(source, "rename.txt"), "keep this line\n");
  const mergeBase = commit(source, "Common ancestor");
  git(source, "switch", "-qc", "feature");
  renameSync(join(source, "rename.txt"), join(source, "file\tname.txt"));
  writeFileSync(join(source, "asset.bin"), Buffer.from([0, 1, 2]));
  let head = commit(source, "Pull request");
  git(source, "update-ref", "refs/pull/42/head", head);
  git(source, "switch", "-q", "main");
  writeFileSync(join(source, "base-only.txt"), "Leave this out of the PR\n");
  const base = commit(source, "Base branch moves");

  git(workspace, "init", "-q", "-b", "user-branch");
  git(workspace, "remote", "add", "origin", "git@github.com:owner/repo.git");
  writeFileSync(join(workspace, "user.txt"), "committed");
  const workspaceHead = commit(workspace, "Unrelated workspace");
  writeFileSync(join(workspace, "user.txt"), "unstaged edits");
  const priorStatus = git(workspace, "status", "--porcelain");
  const priorRefs = git(workspace, "show-ref");
  const priorConfig = readFileSync(join(workspace, ".git", "config"), "utf8");

  let fetches = 0;
  let reportedHead = head;
  const run: typeof execCommand = async (command, args, options) => {
    if (command === "gh") {
      assert.equal(options?.cwd, workspace);
      assert.equal(options?.env?.GH_PROMPT_DISABLED, "1");
      assert.deepEqual(args, ["api", "--hostname", "github.com", "repos/owner/repo/pulls/42"]);
      return {
        stdout: JSON.stringify({
          number: 42, title: "Test real Git objects", state: "open", merged: false, draft: false,
          user: { login: "octocat" }, base: { sha: base, ref: "main", repo: { full_name: "owner/repo" } },
          head: { sha: reportedHead },
        }),
        stderr: "",
      };
    }
    if (args.includes("fetch")) {
      fetches++;
      args = args.map((arg) => arg === "https://github.com/owner/repo.git" ? source : arg);
    }
    return execCommand(command, args, options);
  };

  const [first, second] = await Promise.all([
    readGitHubReview(workspace, "42", false, run),
    readGitHubReview(workspace, "https://github.com/owner/repo/pull/42", false, run),
  ]);
  t.after(() => rmSync(dirname(first.worktree), { recursive: true, force: true }));
  assert.equal(fetches, 1);
  assert.deepEqual(githubReviewDetails.parse(first), first);
  assert.equal(first.worktree, second.worktree);
  assert.equal(first.headSha, head);
  assert.equal(first.baseSha, base);
  assert.equal(first.comparisonBaseSha, mergeBase);
  assert.equal(first.author, "octocat");
  assert.equal(first.state, "OPEN");
  assert.equal(git(first.worktree, "rev-parse", "HEAD"), head);
  assert.equal(git(first.worktree, "branch", "--show-current"), "");
  assert.equal(git(first.worktree, "show", `${mergeBase}:rename.txt`), "keep this line");
  assert.deepEqual(first.files, [
    { path: "asset.bin", status: "added", previousPath: undefined, additions: 0, deletions: 0, binary: true },
    { path: "file\tname.txt", previousPath: "rename.txt", status: "renamed", additions: 0, deletions: 0, binary: false },
  ]);

  // The API and Git fetch can observe different heads if the pull request changes during the request.
  reportedHead = "f".repeat(40);
  await assert.rejects(readGitHubReview(workspace, "42", true, run), /head changed while opening/);

  git(source, "switch", "-q", "feature");
  writeFileSync(join(source, "new.txt"), "new commit");
  head = commit(source, "Update the pull request");
  git(source, "update-ref", "refs/pull/42/head", head);
  reportedHead = head;
  const stale = await readGitHubReview(workspace, "42", false, run);
  assert.equal(stale.changedHead, head);
  assert.equal(stale.headSha, first.headSha);
  assert.equal(stale.worktree, first.worktree);
  assert.deepEqual(stale.files, first.files);

  const refreshed = await readGitHubReview(workspace, "42", true, run);
  t.after(() => rmSync(dirname(refreshed.worktree), { recursive: true, force: true }));
  assert.equal(refreshed.headSha, head);
  assert.equal(refreshed.changedHead, undefined);
  assert.notEqual(refreshed.worktree, first.worktree);
  assert.equal(git(first.worktree, "rev-parse", "HEAD"), first.headSha);
  assert.equal(git(workspace, "rev-parse", "HEAD"), workspaceHead);
  assert.equal(git(workspace, "branch", "--show-current"), "user-branch");
  assert.equal(git(workspace, "status", "--porcelain"), priorStatus);
  assert.equal(git(workspace, "show-ref"), priorRefs);
  assert.equal(readFileSync(join(workspace, ".git", "config"), "utf8"), priorConfig);

  const gitOnly: typeof execCommand = (command, args, options) => {
    assert.equal(command, "git");
    return execCommand(command, args, options);
  };
  const cached = await resolvePinnedGitHubReview(workspace, "42", first.headSha, mergeBase, gitOnly);
  assert.equal(cached?.worktree, first.worktree);
  assert.equal(await resolvePinnedGitHubReview(source, "42", first.headSha, mergeBase, gitOnly), undefined);
  assert.equal(await resolvePinnedGitHubReview(workspace, "42", first.headSha, base, gitOnly), undefined);

  rmSync(refreshed.worktree, { recursive: true, force: true });
  assert.equal(await resolvePinnedGitHubReview(workspace, "42", head, mergeBase, gitOnly), undefined);
  const recovered = await readGitHubReview(workspace, "42", false, run);
  t.after(() => rmSync(dirname(recovered.worktree), { recursive: true, force: true }));
  assert.equal(recovered.headSha, head);
  assert.notEqual(recovered.worktree, refreshed.worktree);

  writeFileSync(join(first.worktree, "reviewer-note.txt"), "preserve a manually edited worktree");
  await disposeGitHubReviews();
  assert.equal(existsSync(dirname(recovered.worktree)), false);
  assert.equal(existsSync(first.worktree), true);
  assert.equal(existsSync(workspace), true);
});

test("ambiguous repositories and GitHub failures produce private, actionable messages", async () => {
  const ambiguous: typeof execCommand = async (command) => {
    assert.equal(command, "git");
    return { stdout: "origin\tgit@github.com:owner/repo.git (fetch)\nupstream\thttps://github.com/other/repo.git (fetch)\n", stderr: "" };
  };
  await assert.rejects(readGitHubReview("/unused", "42", false, ambiguous), /full GitHub PR URL/);
  for (const [status, expected] of [["HTTP 401", /sign in/], ["HTTP 404", /repository permissions/]] as const) {
    const failure: typeof execCommand = async () => { throw new Error(`${status}: private-token`); };
    await assert.rejects(readGitHubReview("/unused", "https://github.com/owner/repo/pull/42", false, failure), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /private-token/);
      return true;
    });
  }
});
