import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { LanguageServerPool, lspUriToPath, type LanguageTarget } from "../server/language-server";

async function fixture(t: TestContext, env: NodeJS.ProcessEnv = {}) {
  const root = await mkdtemp(join(tmpdir(), "paseo-lens-language-"));
  const pool = new LanguageServerPool(env);
  t.after(async () => {
    await pool.close();
    await rm(root, { recursive: true, force: true });
  });

  const text = [
    'import { build, type Builder } from "./types";',
    'const label = "🌿"; export const impl: Builder = { build() { return build(label); } };',
  ].join("\n");
  await Promise.all([
    writeFile(join(root, "review file.ts"), text),
    writeFile(join(root, "types.ts"), [
      "export interface Builder { build(): string }",
      "export function build(label: string) { return label.trim(); }",
    ].join("\n")),
    writeFile(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["*.ts"] })),
  ]);

  const target: LanguageTarget = {
    root, revision: "pr-head", workspaceId: "review", path: "review file.ts", text, validate: async () => true,
  };
  return { pool, root, target };
}

test("only a matching revision and file inside the workspace can reach analysis", async (t) => {
  const { pool, root, target } = await fixture(t);
  assert.equal((await pool.status(target)).status, "missing-server");
  assert.equal((await pool.status({ ...target, validate: async () => false })).status, "stale");
  assert.equal((await pool.status({ ...target, path: "../types.ts" })).status, "stale");
  assert.equal((await pool.status({ ...target, path: "unsupported.rb" })).status, "unsupported");
  assert.equal((await pool.status({ ...target, text: "// text from another revision" })).status, "stale");
  assert.equal(await lspUriToPath(root, pathToFileURL(join(root, target.path)).href), target.path);
  assert.equal(await lspUriToPath(root, pathToFileURL(join(root, "..", "outside.ts")).href), null);
});

test("a symlink cannot move a document outside the language workspace", { skip: process.platform === "win32" }, async (t) => {
  const { pool, root, target } = await fixture(t);
  const outside = await mkdtemp(join(tmpdir(), "paseo-lens-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const outsideFile = join(outside, "outside.ts");
  await writeFile(outsideFile, target.text);
  await symlink(outsideFile, join(root, "linked.ts"));
  assert.equal((await pool.status({ ...target, path: "linked.ts" })).status, "stale");
  assert.equal(await lspUriToPath(root, pathToFileURL(join(root, "linked.ts")).href), null);
});

test("TypeScript resolves an import and references across a real project", {
  skip: !process.env.PASEO_LENS_TYPESCRIPT_LANGUAGE_SERVER,
  timeout: 25_000,
}, async (t) => {
  const { pool, root, target } = await fixture(t, process.env);
  const line = target.text.split("\n")[1];
  const position = { line: 1, character: line.lastIndexOf("build(label)") };
  assert.equal((await pool.status(target)).status, "indexing");
  const definition = await pool.request(target, { method: "definition", position });
  assert.equal(definition.status, "ready", "the configured provider returns the definition");
  assert.ok(definition.features.includes("references"));
  assert.ok(Array.isArray(definition.value));
  assert.equal(definition.value.length, 1);
  const link = definition.value[0];
  assert.equal(await lspUriToPath(root, link.uri ?? link.targetUri), "types.ts");

  const references = await pool.request(target, { method: "references", position });
  assert.equal(references.status, "ready");
  assert.ok(Array.isArray(references.value));
  const files = await Promise.all(references.value.map((ref) => lspUriToPath(root, ref.uri)));
  assert.deepEqual(new Set(files), new Set(["types.ts", "review file.ts"]));

  const implementation = await pool.request({
    ...target, path: "types.ts",
    text: "export interface Builder { build(): string }\nexport function build(label: string) { return label.trim(); }",
  }, { method: "implementation", position: { line: 0, character: 28 } });
  assert.equal(implementation.status, "ready");
  assert.ok(Array.isArray(implementation.value));
  assert.ok(implementation.value.some((entry) => (entry.uri ?? entry.targetUri).includes("review%20file.ts")));

  const halfSurrogate = { line: 1, character: line.indexOf("🌿") + 1 };
  assert.equal((await pool.request(target, { method: "definition", position: halfSurrogate })).status, "unsupported");
  await writeFile(join(root, target.path), "// changed after review snapshot");
  assert.equal((await pool.request(target, { method: "definition", position })).status, "stale");
});
