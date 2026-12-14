import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readLocalBlame, readRevisionBlame } from "../server/blame";
import { captureLocalSource, disposeLocalSources } from "../server/source-text";
import { blameResult } from "../shared/blame";

function repository(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "lens-blame-test-"));
  t.after(async () => {
    await disposeLocalSources();
    rmSync(cwd, { recursive: true, force: true });
  });
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const write = (path: string, text: string) => writeFileSync(join(cwd, path), text);
  git("init", "-q");
  git("config", "user.name", "Paseo Lens");
  git("config", "user.email", "lens@example.test");
  write("file.txt", "alpha\nbeta\ngamma\ndelta\nepsilon\n");
  git("add", "--all");
  git("commit", "-qm", "Original");
  return { cwd, git, write };
}

test("blame groups adjacent committed lines at the requested revision", async (t) => {
  const { cwd, git, write } = repository(t);
  const original = git("rev-parse", "HEAD");
  write("file.txt", "alpha\nbeta\nmodified\ndelta\nepsilon\n");
  git("-c", "user.name=Review Author", "commit", "-qam", "Change one line");
  const head = git("rev-parse", "HEAD");
  write("file.txt", "unrelated checkout contents\n");

  const result = blameResult.parse(await readRevisionBlame(cwd, head, "file.txt"));
  assert.equal(result.kind, "blame");
  assert.equal(result.revision, head);
  assert.deepEqual(result.groups.map(({ startLine, endLine, sha, subject }) => [startLine, endLine, sha, subject]), [
    [1, 2, original, "Original"],
    [3, 3, head, "Change one line"],
    [4, 5, original, "Original"],
  ]);
  assert.equal(result.groups[1].author, "Review Author");
  assert.equal((await readRevisionBlame(cwd, head, "../other.txt")).kind, "unavailable");
});

test("local blame follows a pinned rename, marking only new lines uncommitted after the worktree advances", async (t) => {
  const { cwd, git, write } = repository(t);
  const original = git("rev-parse", "HEAD");
  renameSync(join(cwd, "file.txt"), join(cwd, "renamed.txt"));
  write("renamed.txt", "alpha\nbeta\nmodified\ndelta\nepsilon\n");
  const snapshot = await captureLocalSource("workspace", cwd);
  assert.equal(snapshot.files[0].status, "renamed");
  write("renamed.txt", "outside the snapshot\n");
  git("add", "--all");
  git("commit", "-qm", "Advance HEAD");
  const actualHead = git("rev-parse", "HEAD");
  const actualObjects = git("count-objects", "-v");

  const result = blameResult.parse(await readLocalBlame("workspace", snapshot.fingerprint, { path: "renamed.txt", side: "new" }));
  assert.equal(result.kind, "blame");
  assert.equal(result.revision, snapshot.fingerprint);
  assert.deepEqual(result.groups.map(({ startLine, endLine, sha }) => [startLine, endLine, sha]), [
    [1, 2, original],
    [3, 3, null],
    [4, 5, original],
  ]);
  assert.equal(result.groups[1].author, "Uncommitted");

  const before = await readLocalBlame("workspace", snapshot.fingerprint, { path: "renamed.txt", side: "old" });
  assert.equal(before.kind, "blame");
  assert.equal(before.path, "file.txt");
  assert.deepEqual(before.groups.map(({ startLine, endLine, sha }) => [startLine, endLine, sha]), [[1, 5, original]]);
  assert.equal((await readLocalBlame("another", snapshot.fingerprint, { path: "renamed.txt", side: "new" })).kind, "unavailable");
  assert.equal(git("rev-parse", "HEAD"), actualHead);
  assert.equal(git("count-objects", "-v"), actualObjects);
});
