import assert from "node:assert/strict";
import { test } from "node:test";
import { REVIEW_KEY_ACTIONS, REVIEW_KEYMAP } from "../shared/keymap";

test("review bindings use distinct action IDs and chords", () => {
  const bindings = REVIEW_KEY_ACTIONS.map((key) => REVIEW_KEYMAP[key]);
  assert.equal(new Set(bindings.map(({ action }) => action)).size, bindings.length);
  assert.equal(new Set(bindings.map(({ combo }) => combo)).size, bindings.length);
  for (const { combo } of bindings) {
    assert.equal(bindings.some((binding) => binding.combo.startsWith(`${combo} `)), false);
    assert.doesNotMatch(combo, /\bTab\b/);
  }
});
