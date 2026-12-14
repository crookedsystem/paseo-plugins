import assert from "node:assert/strict";
import { test } from "node:test";
import { hiddenFoldingRanges, isFoldedLine, parseFoldingRanges, parseSelectionRanges, revealFoldedLine } from "../shared/language-folds";

test("reveals a hidden destination through nested folds and preserves unrelated collapses", () => {
  const folds = parseFoldingRanges([
    { startLine: 1, endLine: 8 }, { startLine: 2, endLine: 5 }, { startLine: 10, endLine: 12 },
    { startLine: 13, endLine: 22 }, { startLine: 9, endLine: 9 },
  ], 16);
  const collapsed = new Set(folds.map((fold) => fold.id));
  const hidden = hiddenFoldingRanges(folds, collapsed);
  assert.deepEqual(hidden, [{ start: 2, end: 8 }, { start: 11, end: 12 }]);
  assert.equal(isFoldedLine(hidden, 1), false);
  assert.equal(isFoldedLine(hidden, 4), true);
  const revealed = revealFoldedLine(folds, collapsed, 4);
  assert.deepEqual(revealed, new Set(["10:12"]));
  assert.equal(isFoldedLine(hiddenFoldingRanges(folds, revealed), 4), false);
  assert.equal(collapsed.size, 3);
});

test("selection expands through containing syntax ranges and rejects unrelated provider parents", () => {
  const position = { line: 1, character: 1 };
  const inner = { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } };
  const outer = { start: { line: 0, character: 0 }, end: { line: 2, character: 0 } };
  const invalid = { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } };
  const selections = parseSelectionRanges([
    { range: inner, parent: { range: inner, parent: { range: outer, parent: { range: invalid } } } },
  ], position, ["{", "abc", "}"]);
  assert.deepEqual(selections, [inner, outer]);
});
