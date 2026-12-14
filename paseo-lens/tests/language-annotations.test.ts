import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCodeLenses, parseInlayHints, parseSemanticTokens, semanticLineSegments } from "../shared/language-annotations";

test("decodes relative semantic token positions without changing the source or its UTF-16 offsets", () => {
  const lines = ["🌿one two", "  fn()"];
  const tokens = parseSemanticTokens({
    data: [0, 2, 3, 0, 1, 0, 4, 3, 0, 0, 1, 2, 2, 1, 0],
  }, { tokenTypes: ["variable", "function"], tokenModifiers: ["declaration"] }, lines);
  assert.deepEqual(tokens, [
    { line: 0, character: 2, length: 3, type: "variable", modifiers: ["declaration"] },
    { line: 0, character: 6, length: 3, type: "variable", modifiers: [] },
    { line: 1, character: 2, length: 2, type: "function", modifiers: [] },
  ]);
  const segments = semanticLineSegments(lines[0], tokens.filter(({ line }) => line === 0));
  assert.equal(segments.map(({ text }) => text).join(""), lines[0]);
  assert.deepEqual(segments.map(({ character }) => character), [0, 2, 5, 6]);
});

test("annotation labels carry no provider edits or commands", () => {
  const position = { line: 0, character: 0 };
  const range = { start: position, end: { line: 0, character: 4 } };
  const hints = parseInlayHints([{
    position, kind: 1, label: [{ value: ": " }, { value: "string", command: { command: "edit" } }],
    textEdits: [{ range, newText: ": string" }],
  }], ["name"]);
  assert.deepEqual(hints, [{ ...position, kind: "type", label: ": string" }]);
  const lenses = parseCodeLenses([
    { range, command: { title: "2 references", command: "showReferences", arguments: ["discard"] } },
    { range, command: { title: "Apply refactoring", command: "typescript.applyRefactor" } },
    { range, data: { opaque: "unresolved" } },
  ], ["name"]);
  assert.deepEqual(lenses, [{ ...position, label: "2 references" }]);
});
