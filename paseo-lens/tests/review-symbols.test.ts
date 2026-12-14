import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocumentSymbols, parseWorkspaceSymbols } from "../shared/review-symbols";

const declaration = { start: { line: 2, character: 0 }, end: { line: 5, character: 0 } };
const name = { start: { line: 2, character: 7 }, end: { line: 2, character: 12 } };

test("the document outline follows provider nesting and prefers the name's range", () => {
  const rows = parseDocumentSymbols([
    { name: "Shape", kind: 5, range: declaration, selectionRange: name, children: [
      { name: "width", kind: 7, range: { start: { line: 3, character: 2 }, end: { line: 3, character: 7 } } },
    ] },
    { name: "Legacy", kind: 12, location: { uri: "shape.ts", range: name }, containerName: "Namespace" },
  ], "shape.ts");
  assert.deepEqual(rows.map(({ name: label, kind, line, column }) => [label, kind, line, column]), [
    ["Shape", "Class", 3, 8], ["Legacy", "Function", 3, 8],
  ]);
  assert.deepEqual(rows[0].children.map(({ name: label, kind, line }) => [label, kind, line]), [
    ["width", "Property", 4],
  ]);
  assert.equal(rows[1].children.length, 0);
});

test("workspace symbols include unchanged scoped files and report unresolved ranges as partial", () => {
  const workspace = parseWorkspaceSymbols([
    { name: "Shape", kind: 5, location: { uri: "untouched/shape.ts", range: name } },
    { name: "Missing range", kind: 12, location: { uri: "src/deferred.ts" } },
    { name: "External", kind: 5, location: { uri: "file:///external/shape.ts", range: name } },
  ]);
  assert.equal(workspace.partial, true);
  assert.deepEqual(workspace.symbols.map(({ name: label, path, kind, line }) => [label, path, kind, line]), [
    ["Shape", "untouched/shape.ts", "Class", 3],
  ]);
  assert.equal(parseWorkspaceSymbols(null).partial, false);
});
