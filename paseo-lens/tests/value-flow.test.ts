import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { LanguageTarget } from "../server/language-server/targets";
import { findValueFlow } from "../server/value-flow";

test("traces arguments, parameters and returned values across a resolved import", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "paseo-lens-value-flow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const previous = process.env.PASEO_LENS_TSSERVER;
  process.env.PASEO_LENS_TSSERVER = createRequire(__filename).resolve("typescript/lib/tsserver.js");
  t.after(() => {
    if (previous === undefined) delete process.env.PASEO_LENS_TSSERVER;
    else process.env.PASEO_LENS_TSSERVER = previous;
  });
  const files = {
    "colors.ts": [
      "export function shade(color: string) {",
      '  function nested() { return "not the caller’s return"; }',
      "  return color;",
      "}",
    ].join("\n"),
    "use.ts": [
      'import { shade as paint } from "./colors";',
      'export const tinted = paint("leaf");',
    ].join("\n"),
    "unrelated.ts": 'function paint(color: string) { return color; }\npaint("unrelated");',
  };
  await Promise.all(Object.entries(files).map(([path, text]) => writeFile(join(root, path), text)));
  function target(path: keyof typeof files): LanguageTarget {
    return { root, path, text: files[path], workspaceId: "colors", revision: "initial", validate: async () => true };
  }

  const argumentToParameter = await findValueFlow(target("use.ts"), { line: 1, character: 30 }, "from");
  assert.equal(argumentToParameter.status, "ready");
  assert.deepEqual(argumentToParameter.results.map(({ path, line, label }) => [path, line, label]), [
    ["colors.ts", 0, "Parameter color"],
  ]);

  const parameterFromArgument = await findValueFlow(target("colors.ts"), { line: 0, character: 24 }, "to");
  assert.equal(parameterFromArgument.status, "ready");
  assert.deepEqual(parameterFromArgument.results.map(({ path, line, label }) => [path, line, label]), [
    ["use.ts", 1, "Argument 1 to color"],
  ]);

  const returnFromCallee = await findValueFlow(target("use.ts"), { line: 1, character: 23 }, "to");
  assert.equal(returnFromCallee.status, "ready");
  assert.deepEqual(returnFromCallee.results.map(({ path, line, preview }) => [path, line, preview]), [
    ["colors.ts", 2, "return color;"],
  ]);

  const returnToCaller = await findValueFlow(target("colors.ts"), { line: 2, character: 4 }, "from");
  assert.equal(returnToCaller.status, "ready");
  assert.deepEqual(returnToCaller.results.map(({ path, line, label }) => [path, line, label]), [
    ["use.ts", 1, "Uses the returned value"],
  ]);
});
