import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readCommitReview, readReviewHistory } from "../server/history";
import { commitReview, historyPage } from "../shared/history";

function repository(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "lens-history-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const write = (path: string, contents: string) => writeFileSync(join(cwd, path), contents);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Paseo Lens");
  git("config", "user.email", "lens@example.test");
  write("initial.txt", "base\n");
  git("add", "--all");
  git("commit", "-qm", "Create history fixture");
  return { cwd, git, write };
}

test("repository history is pinned and file history follows a renamed literal path", async (t) => {
  const { cwd, git, write } = repository(t);
  git("mv", "initial.txt", "renamed[1].txt");
  git("commit", "-qm", "Rename file", "-m", "Retain this paragraph in commit details.");
  const head = git("rev-parse", "HEAD");
  write("another.txt", "outside the review\n");
  git("add", "--all");
  git("commit", "-qm", "Advance repository");

  const repo = historyPage.parse(await readReviewHistory(cwd, head));
  const file = historyPage.parse(await readReviewHistory(cwd, head, { path: "renamed[1].txt" }));
  assert.deepEqual(repo.commits.map(({ subject }) => subject), ["Rename file", "Create history fixture"]);
  assert.deepEqual(file.commits.map(({ sha }) => sha), repo.commits.map(({ sha }) => sha));
  assert.equal(repo.commits[0].sha, head);
  assert.equal(repo.commits[0].message, "Rename file\n\nRetain this paragraph in commit details.");
  assert.equal(repo.nextOffset, null);
  assert.deepEqual(await readReviewHistory(cwd, head, { path: "another.txt" }), { commits: [], nextOffset: null });
  assert.deepEqual((await readReviewHistory(cwd, head, { offset: 1 })).commits, repo.commits.slice(1));
});

test("commit review compares a root commit with an empty tree and a merge with its first parent", async (t) => {
  const { cwd, git, write } = repository(t);
  const root = git("rev-parse", "HEAD");
  git("switch", "-qc", "topic");
  write("topic.txt", "from topic\n");
  git("add", "--all");
  git("commit", "-qm", "Add topic file");
  git("switch", "-q", "main");
  write("initial.txt", "advanced main\n");
  git("commit", "-qam", "Update main");
  const firstParent = git("rev-parse", "HEAD");
  git("merge", "--no-ff", "-qm", "Merge topic", "topic");
  const head = git("rev-parse", "HEAD");

  const rootReview = commitReview.parse(await readCommitReview(cwd, head, root));
  assert.equal(rootReview.commit.parent, null);
  assert.deepEqual(rootReview.files.map(({ path, status }) => [path, status]), [["initial.txt", "added"]]);
  const merge = commitReview.parse(await readCommitReview(cwd, head, head));
  assert.equal(merge.commit.parent, firstParent);
  assert.deepEqual(merge.files.map(({ path, status }) => [path, status]), [["topic.txt", "added"]]);
  assert.match(merge.files[0].patch, /^\+from topic$/m);
  await assert.rejects(readCommitReview(cwd, firstParent, head));
});
