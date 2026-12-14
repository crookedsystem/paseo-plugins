import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readLocalReview } from "../server/local-review";
import { localReviewSnapshot } from "../shared/local-review";

function repository(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "lens-local-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const write = (path: string, value: string | Buffer) => writeFileSync(join(cwd, path), value);
  git("init", "-q");
  git("config", "user.name", "Paseo Lens");
  git("config", "user.email", "lens@example.test");
  write(".gitignore", "*.private\n");
  write("working.txt", "original\n");
  write("deleted.txt", "delete me\n");
  write("move me.txt", "move me\n");
  git("add", "--all");
  git("commit", "-qm", "Create local review fixture");
  return { cwd, git, write };
}

test("Current compares HEAD with staged, unstaged and non-ignored new files without changing the repository", async (t) => {
  const { cwd, git, write } = repository(t);
  const head = git("rev-parse", "HEAD");
  write("working.txt", "staged contents\n");
  git("add", "--", "working.txt");
  write("working.txt", "unstaged contents\ntext\u2028diff --git is not a header\n");
  git("rm", "--", "deleted.txt");
  write("new.txt", "new\nfile\n");
  write("hidden.private", "ignored\n");
  write("staged.private", "explicitly tracked\n");
  git("add", "-f", "--", "staged.private");

  const existingIndex = readFileSync(join(cwd, ".git", "index"));
  const objectCount = git("count-objects", "-v");
  const snapshot = localReviewSnapshot.parse(await readLocalReview(cwd));
  const { files } = snapshot;
  assert.equal(snapshot.head, head);
  assert.deepEqual(files.map(({ path, status, additions, deletions }) => [path, status, additions, deletions]), [
    ["deleted.txt", "deleted", 0, 1],
    ["new.txt", "added", 2, 0],
    ["staged.private", "added", 1, 0],
    ["working.txt", "modified", 2, 1],
  ]);
  assert.match(files[3].patch, /^\+unstaged contents$/m);
  assert.doesNotMatch(files[3].patch, /^\+staged contents$/m);
  assert.equal(files[0].afterOid, null);
  assert.equal(files[1].beforeOid, null);
  assert.equal(git("count-objects", "-v"), objectCount);
  assert.deepEqual(readFileSync(join(cwd, ".git", "index")), existingIndex);
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(cwd, "working.txt"), "utf8"), "unstaged contents\ntext\u2028diff --git is not a header\n");
});

test("a linked worktree has its own HEAD and stays clean when only another worktree changes", async (t) => {
  const { cwd, git, write } = repository(t);
  const head = git("rev-parse", "HEAD");
  const linked = join(cwd, "linked");
  git("worktree", "add", "-q", "--detach", linked, head);
  write("working.txt", "different checkout\n");
  git("commit", "-qam", "Advance the main checkout");

  const snapshot = await readLocalReview(linked);
  assert.equal(snapshot.head, head);
  assert.deepEqual(snapshot.files, []);
  assert.equal(snapshot.fingerprint, (await readLocalReview(linked)).fingerprint);
});

test("copying the index preserves detection of a same-size change with a matching file timestamp", async (t) => {
  const { cwd, git, write } = repository(t);
  git("config", "core.checkStat", "minimal");
  git("config", "core.trustctime", "false");
  const seconds = Math.floor(Date.now() / 1000) - 3_600;
  const path = join(cwd, "working.txt");
  utimesSync(path, seconds, seconds);
  git("add", "--", "working.txt");
  utimesSync(join(cwd, ".git", "index"), seconds, seconds);
  write("working.txt", "modified\n");
  utimesSync(path, seconds, seconds);

  const { files } = await readLocalReview(cwd);
  assert.deepEqual(files.map(({ path }) => path), ["working.txt"]);
  assert.match(files[0].patch, /^\+modified$/m);
});

test("refresh preserves diff identity for unchanged files and detects binary content changes", async (t) => {
  const { cwd, write } = repository(t);
  renameSync(join(cwd, "move me.txt"), join(cwd, "moved\tthere\n.txt"));
  write("binary", Buffer.from([0, 1, 2, 3]));
  const first = await readLocalReview(cwd);
  assert.deepEqual(first.files.map(({ path, previousPath, status, binary }) => [path, previousPath, status, binary]), [
    ["binary", undefined, "added", true],
    ["moved\tthere\n.txt", "move me.txt", "renamed", false],
  ]);

  write("binary", Buffer.from([0, 3, 2, 1]));
  const second = await readLocalReview(cwd);
  assert.notEqual(second.fingerprint, first.fingerprint);
  assert.notEqual(second.files[0].fingerprint, first.files[0].fingerprint);
  assert.equal(second.files[1].fingerprint, first.files[1].fingerprint);
  assert.match(second.files[0].patch, /Binary files/);
});

test("type changes keep both sides of the worktree diff", { skip: process.platform === "win32" }, async (t) => {
  const { cwd } = repository(t);
  rmSync(join(cwd, "working.txt"));
  symlinkSync("move me.txt", join(cwd, "working.txt"));
  const { files } = await readLocalReview(cwd);
  assert.equal(files.length, 1);
  assert.equal(files[0].status, "type-changed");
  assert.match(files[0].patch, /^-original$/m);
  assert.match(files[0].patch, /^\+move me\.txt$/m);
});

test("capturing the snapshot does not run repository clean filters", async (t) => {
  const { cwd, git, write } = repository(t);
  write(".gitattributes", "working.txt filter=lens-test\n");
  git("config", "filter.lens-test.clean", "exit 42");
  git("config", "filter.lens-test.required", "true");
  write("working.txt", "updated\n");
  const { files } = await readLocalReview(cwd);
  assert.match(files.find(({ path }) => path === "working.txt")?.patch ?? "", /^\+updated$/m);
});
