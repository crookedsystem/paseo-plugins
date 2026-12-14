import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosticsAtLine, parseDiagnostics, sortDiagnostics, stepDiagnostic } from "../shared/language-diagnostics";

test("normalizes exact diagnostic ranges, severity and ordering for inline and Problems navigation", () => {
  const warning = {
    severity: 2, message: "Unused declaration.", source: "typescript", code: 6133,
    range: { start: { line: 1, character: 1 }, end: { line: 2, character: 0 } },
  };
  const error = {
    message: "Expected a return.",
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
  };
  const lines = ["x", " abc", ""];
  const items = parseDiagnostics("src/a.ts", [warning, error, warning, {
    ...error, range: { start: { line: 0, character: 100 }, end: { line: 0, character: 103 } },
  }], lines);
  assert.deepEqual(items.map(({ severity }) => severity), ["error", "warning"]);
  assert.equal(items[1].source, "typescript");
  assert.equal(items[1].code, 6133);
  assert.deepEqual(diagnosticsAtLine(items, 1), [items[1]]);
  assert.deepEqual(diagnosticsAtLine(items, 2), []);
  const globallySorted = sortDiagnostics([...parseDiagnostics("src/b.ts", [error], lines), ...items]);
  assert.deepEqual(globallySorted.map(({ path }) => path), ["src/a.ts", "src/a.ts", "src/b.ts"]);
  assert.equal(stepDiagnostic(globallySorted, undefined, "previous")?.path, "src/b.ts");
  assert.equal(stepDiagnostic(globallySorted, globallySorted[2].id, "next")?.id, items[0].id);
});
