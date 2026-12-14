import assert from "node:assert/strict";
import { test } from "node:test";
import { alignSplitLines, parsePatch } from "../shared/patch";

test("diff lines retain independent one-based coordinates across hunks", () => {
  const [first, second] = parsePatch([
    "--- a/file", "+++ b/file", "@@ -2,3 +4,2 @@", " context", "-deleted", "-also deleted", "+added",
    "\\ No newline at end of file", "@@ -9,0 +11,1 @@", "+new", "",
  ].join("\n"));
  assert.deepEqual(first.lines.map(({ oldLine, newLine }) => [oldLine, newLine]), [
    [2, 4], [3, undefined], [4, undefined], [undefined, 5],
  ]);
  assert.equal(first.lines[3].noNewline, true);
  assert.deepEqual(second.lines, [{ kind: "add", newLine: 11, text: "new" }]);
  assert.deepEqual(alignSplitLines(first.lines).map(({ old, new: head }) => [old?.oldLine, head?.newLine]), [
    [2, 4], [3, 5], [4, undefined],
  ]);
});
