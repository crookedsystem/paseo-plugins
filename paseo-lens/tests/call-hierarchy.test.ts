import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCallHierarchy } from "../shared/call-hierarchy";

const callable = {
  itemId: "session-one",
  path: "src/caller.ts",
  name: "render",
  kind: 12,
  range: { start: { line: 5, character: 0 }, end: { line: 9, character: 1 } },
  selectionRange: { start: { line: 5, character: 9 }, end: { line: 5, character: 15 } },
};
const site = { start: { line: 7, character: 2 }, end: { line: 7, character: 9 } };

test("caller and callee call sites stay in the file where the call appears", () => {
  const [caller] = parseCallHierarchy([{ from: callable, fromRanges: [site] }], "incoming", "src/target.ts");
  const [callee] = parseCallHierarchy([{ to: callable, fromRanges: [site] }], "outgoing", "src/target.ts");
  assert.deepEqual([caller.path, caller.line, caller.column, caller.kind, caller.edgeLabel], [
    "src/caller.ts", 6, 10, "Function", "Caller",
  ]);
  assert.deepEqual(caller.callSites, [{ path: "src/caller.ts", line: 8, column: 3, endLine: 8, endColumn: 10 }]);
  assert.equal(callee.edgeLabel, "Callee");
  assert.deepEqual(callee.callSites, [{ path: "src/target.ts", line: 8, column: 3, endLine: 8, endColumn: 10 }]);
});

test("a reissued expansion token does not hide a cycle or duplicate its call site", () => {
  const [root] = parseCallHierarchy([callable], "root");
  const rows = parseCallHierarchy([
    { from: { ...callable, itemId: "session-two" }, fromRanges: [site] },
    { from: { ...callable, itemId: "session-three" }, fromRanges: [site] },
    { from: { ...callable, path: "../private.ts" }, fromRanges: [site] },
  ], "incoming", undefined, new Set([root.identity]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "session-two");
  assert.equal(rows[0].cycle, true);
  assert.equal(rows[0].callSites.length, 1);
});
