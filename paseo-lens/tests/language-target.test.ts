import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { LanguageTargetStore } from "../server/language-target";

const exec = promisify(execFile);

test("materializes the frozen index and earlier Git tree without using the live checkout", async (t) => {
  const repository = await mkdtemp(join(tmpdir(), "paseo-lens-language-source-"));
  const cache = new LanguageTargetStore();
  t.after(async () => {
    await cache.close();
    await rm(repository, { recursive: true, force: true });
  });
  const git = async (args: string[], options: { encoding?: BufferEncoding; maxBuffer?: number } = {}) => (
    await exec("git", args, { cwd: repository, encoding: options.encoding ?? "utf8", maxBuffer: options.maxBuffer })
  ).stdout;
  const path = "café.ts";
  const baseText = 'export const greeting = "base";';
  const localText = 'export const greeting = "indexed";';
  const sharedText = "export const shared = 1;";
  await git(["init", "-q"]);
  await writeFile(join(repository, path), baseText);
  await writeFile(join(repository, "unchanged.ts"), sharedText);
  if (process.platform !== "win32") await symlink("unchanged.ts", join(repository, "alias.ts"));
  await git(["add", "."]);
  await git(["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "Initial"]);
  const head = (await git(["rev-parse", "HEAD"])).trim();
  await writeFile(join(repository, path), localText);
  await writeFile(join(repository, "added.ts"), "export const added = 1;");
  await git(["add", path, "added.ts"]);
  await writeFile(join(repository, path), 'export const greeting = "live";');
  await git(["config", "filter.unused.smudge", "false"]);
  await writeFile(join(repository, ".gitattributes"), "*.ts filter=unused\n");

  const sharedInput = { workspaceId: "workspace", repository, path };
  const local = await cache.withTarget({
    ...sharedInput, text: localText, revision: "captured", source: { kind: "index", git },
  }, async ({ root }) => {
    assert.equal(await readFile(join(root, path), "utf8"), localText);
    assert.equal(await readFile(join(root, "unchanged.ts"), "utf8"), sharedText);
    assert.equal(await readFile(join(root, "added.ts"), "utf8"), "export const added = 1;");
    await assert.rejects(readFile(join(root, "alias.ts")), { code: "ENOENT" });
    return root;
  });
  const base = await cache.withTarget({
    ...sharedInput, text: baseText, revision: head, source: { kind: "tree", tree: head, git },
  }, async ({ root }) => {
    assert.equal(await readFile(join(root, path), "utf8"), baseText);
    await assert.rejects(readFile(join(root, "added.ts")), { code: "ENOENT" });
    return root;
  });
  assert.ok(local);
  assert.ok(base);
  assert.notEqual(base, local);

  const mismatched = await cache.withTarget({
    ...sharedInput, text: localText, revision: head, source: { kind: "tree", tree: head, git },
  }, async () => "unexpected");
  assert.equal(mismatched, undefined);
  await cache.close();
  await assert.rejects(readFile(join(base, path)), { code: "ENOENT" });
  await assert.rejects(readFile(join(local, path)), { code: "ENOENT" });
  assert.equal(await readFile(join(repository, path), "utf8"), 'export const greeting = "live";');
});
