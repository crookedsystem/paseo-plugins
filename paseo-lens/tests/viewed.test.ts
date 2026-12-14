import assert from "node:assert/strict";
import { test } from "node:test";
import { viewedProgress } from "../shared/viewed";

test("review progress preserves unchanged files and marks changed signatures for another look", () => {
  const files = new Map([["stable.ts", "same"], ["edited.ts", "new"], ["new.ts", "new"]]);
  const result = viewedProgress(files, { "stable.ts": "same", "edited.ts": "old", "removed.ts": "gone" });
  assert.deepEqual([...result.viewed], ["stable.ts"]);
  assert.deepEqual([...result.updated], ["edited.ts"]);
});
