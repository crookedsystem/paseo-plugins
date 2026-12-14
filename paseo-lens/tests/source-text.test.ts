import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { captureLocalSource, disposeLocalSources, readGitHubSource, readLocalSource } from "../server/source-text";

function repository(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "lens-source-test-"));
  t.after(async () => {
    await disposeLocalSources();
    rmSync(cwd, { recursive: true, force: true });
  });
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Paseo Lens");
  git("config", "user.email", "lens@example.test");
  writeFileSync(join(cwd, "file.txt"), "previous\ncontext\n");
  git("add", "--all");
  git("commit", "-qm", "Create source fixture");
  return { cwd, git };
}

test("both sides of a local source selection stay pinned when the worktree and its HEAD change", async (t) => {
  const { cwd, git } = repository(t);
  const base = git("rev-parse", "HEAD");
  renameSync(join(cwd, "file.txt"), join(cwd, "renamed.txt"));
  const snapshot = await captureLocalSource("first", cwd);
  assert.equal(snapshot.files[0].status, "renamed");
  writeFileSync(join(cwd, "renamed.txt"), "later\ncontext\n");
  git("add", "--all");
  git("commit", "-qm", "Advance HEAD");
  const position = { path: "renamed.txt", line: 2, column: 4 };

  assert.deepEqual(await readLocalSource("first", snapshot.fingerprint, { ...position, side: "old" }), {
    kind: "text", path: "file.txt", revision: base, line: 2, column: 4, text: "previous\ncontext\n",
  });
  assert.deepEqual(await readLocalSource("first", snapshot.fingerprint, { ...position, side: "new" }), {
    kind: "text", path: "renamed.txt", revision: snapshot.fingerprint, line: 2, column: 4, text: "previous\ncontext\n",
  });
  assert.equal((await readLocalSource("another", snapshot.fingerprint, { ...position, side: "new" })).kind, "unavailable");
  assert.equal((await readLocalSource("first", snapshot.fingerprint, { ...position, side: "new", line: 3 })).kind, "unavailable");
});

test("old and new PR lines read the precise merge-base and pinned head blobs", async (t) => {
  const { cwd, git } = repository(t);
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, "file.txt"), "head λ\ncontext\n");
  git("commit", "-qam", "Update the review head");
  const head = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, "file.txt"), "outside the review\n");
  const review = { worktree: cwd, comparisonBaseSha: base, headSha: head };
  const position = { path: "file.txt", line: 1, column: 3 };

  assert.deepEqual(await readGitHubSource(review, { ...position, side: "old" }), {
    kind: "text", path: "file.txt", revision: base, line: 1, column: 3, text: "previous\ncontext\n",
  });
  assert.deepEqual(await readGitHubSource(review, { ...position, side: "new" }), {
    kind: "text", path: "file.txt", revision: head, line: 1, column: 3, text: "head λ\ncontext\n",
  });
  assert.equal((await readGitHubSource(review, { ...position, path: "../other.txt", side: "new" })).kind, "unavailable");
});

test("binary content and missing sides produce an unavailable state", async (t) => {
  const { cwd } = repository(t);
  writeFileSync(join(cwd, "binary"), Buffer.from([1, 0, 3]));
  writeFileSync(join(cwd, "new"), "current source");
  const snapshot = await captureLocalSource("sample", cwd);
  const position = { line: 1, column: 1 };
  assert.equal((await readLocalSource("sample", snapshot.fingerprint, { ...position, path: "binary", side: "new" })).kind, "unavailable");
  assert.equal((await readLocalSource("sample", snapshot.fingerprint, { ...position, path: "new", side: "old" })).kind, "unavailable");
});
