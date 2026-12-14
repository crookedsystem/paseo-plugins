import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LanguageServerPool } from "../server/language-server";
import { parseCodeLenses, parseInlayHints, parseSemanticTokens } from "../shared/language-annotations";

test("TypeScript returns semantic classes, type hints and read-only CodeLens counts", {
  skip: !process.env.PASEO_LENS_TYPESCRIPT_LANGUAGE_SERVER,
  timeout: 25_000,
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "paseo-lens-provider-annotations-"));
  const pool = new LanguageServerPool();
  t.after(async () => {
    await pool.close();
    await rm(root, { recursive: true, force: true });
  });
  const text = [
    "export function paint(color: string) { return color.trim(); }",
    'export const painted = paint("green");',
  ].join("\n");
  const path = "paint.ts";
  await writeFile(join(root, path), text);
  await writeFile(join(root, "tsconfig.json"), '{"include":["*.ts"]}');
  const target = { root, path, text, workspaceId: "workspace", revision: "review", validate: async () => true };
  const lines = text.split("\n");
  const semantic = await pool.request(target, { method: "semanticTokens" });
  assert.equal(semantic.status, "ready");
  assert.ok(parseSemanticTokens(semantic.value, semantic.tokenLegend, lines).some((token) => token.type === "function"));
  const hints = await pool.request(target, {
    method: "inlayHints", range: { start: { line: 0, character: 0 }, end: { line: 1, character: lines[1].length } },
  });
  assert.equal(hints.status, "ready");
  assert.ok(parseInlayHints(hints.value, lines).some((hint) => hint.kind === "parameter" && hint.label.includes("color")));
  assert.ok(parseInlayHints(hints.value, lines).some((hint) => hint.kind === "type"));
  const lenses = await pool.request(target, { method: "codeLenses" });
  assert.equal(lenses.status, "ready");
  assert.ok(parseCodeLenses(lenses.value, lines).some((lens) => lens.label === "1 reference" && lens.line === 0));
  assert.ok(Array.isArray(lenses.value));
  assert.ok(lenses.value.every((item) => Object.keys(item.command).length === 1 && item.command.title));
});
