import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTypeHierarchy } from "../shared/type-hierarchy";

test("type and method edges use the explicit relationship provider and keep preview coordinates", () => {
  const range = { start: { line: 4, character: 5 }, end: { line: 4, character: 9 } };
  const item = { itemId: "next", path: "types.ts", range, name: "Base", kind: 11 };
  const [type] = parseTypeHierarchy([item], "supertypes");
  const [interfaceType] = parseTypeHierarchy([item], "interfaces");
  const [method] = parseTypeHierarchy([{ ...item, kind: 6, name: "call", itemId: "override" }], "overrides");
  assert.deepEqual([type.kind, type.edgeLabel, type.line, type.column], ["Interface", "Supertype", 5, 6]);
  assert.equal(interfaceType.edgeLabel, "Implemented interface");
  assert.deepEqual([method.kind, method.edgeLabel], ["Method", "Override"]);
  assert.equal(parseTypeHierarchy([{ ...item, itemId: "again" }], "subtypes", new Set([type.identity]))[0].cycle, true);
});
