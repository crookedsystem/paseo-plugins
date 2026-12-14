import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findTestRelationships } from "../server/test-relationships";
import type { LanguageTarget } from "../server/language-server/targets";

test("links a production symbol and multiple verified test callbacks in both directions", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "paseo-lens-related-tests-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const previous = process.env.PASEO_LENS_TSSERVER;
  process.env.PASEO_LENS_TSSERVER = createRequire(__filename).resolve("typescript/lib/tsserver.js");
  t.after(() => {
    if (previous === undefined) delete process.env.PASEO_LENS_TSSERVER;
    else process.env.PASEO_LENS_TSSERVER = previous;
  });
  const files = {
    "math.ts": "export function add(a: number, b: number) { return a + b; }\nexport const multiply = (a: number, b: number) => a * b;",
    "client.ts": "import { add as total } from \"./math\";\nexport const result = total(2, 3);",
    "runtime.ts": [
      'import { add as total, multiply } from "./math";',
      'import { test as scenario } from "node:test";',
      'scenario("adds values", () => total(1, 2));',
      'scenario("multiplies values", () => multiply(2, 3));',
    ].join("\n"),
    "suite.ts": [
      'import { add } from "./math";',
      'import * as suite from "vitest";',
      'suite.it.only("adds negative numbers", () => add(-1, -2));',
    ].join("\n"),
    "decoy.test.ts": [
      'import { add } from "./math";',
      'const test = (_title: string, callback: () => number) => callback();',
      'test("ordinary callback", () => add(1, 2));',
    ].join("\n"),
  };
  await Promise.all(Object.entries(files).map(([path, text]) => writeFile(join(root, path), text)));
  function target(path: keyof typeof files): LanguageTarget {
    return { root, path, text: files[path], workspaceId: "math", revision: "initial", validate: async () => true };
  }

  const tests = await findTestRelationships(target("math.ts"), { line: 0, character: 17 }, "tests");
  assert.equal(tests.status, "ready");
  assert.deepEqual(tests.results.map(({ path, label }) => [path, label]).sort(), [
    ["runtime.ts", "adds values"],
    ["suite.ts", "adds negative numbers"],
  ]);
  const imported = await findTestRelationships(target("client.ts"), { line: 1, character: 22 }, "tests");
  assert.equal(imported.status, "ready");
  assert.deepEqual(imported.results.map(({ label }) => label).sort(), ["adds negative numbers", "adds values"]);
  const subjects = await findTestRelationships(target("runtime.ts"), { line: 2, character: 31 }, "subject");
  assert.equal(subjects.status, "ready");
  assert.deepEqual(subjects.results.map(({ path, label, line, character }) => [path, label, line, character]), [
    ["math.ts", "add", 0, 16],
  ]);
});

test("an unsupported language never returns guessed related tests", async () => {
  const result = await findTestRelationships({
    root: "/unused", path: "value.py", text: "value = 1", workspaceId: "demo", revision: "head",
    validate: async () => true,
  }, { line: 0, character: 1 }, "tests");
  assert.equal(result.status, "unsupported");
});
