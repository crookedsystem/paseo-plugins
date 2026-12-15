import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isFollowUpPointerPress, isLineInReviewRange, parseReviewRange, rangeBetween, reviewRangeScrollDelta, selectReviewEndpoint,
  type ReviewLinePosition,
} from "../shared/review-range";

const old = (line: number): ReviewLinePosition => ({ side: "old", line });
const current = (line: number): ReviewLinePosition => ({ side: "new", line });

test("reverse selection is inclusive and never crosses sides", () => {
  const range = rangeBetween(old(24), old(18));
  assert.deepEqual(range, { side: "old", start: 18, end: 24 });
  assert.equal(isLineInReviewRange(range, old(18)), true);
  assert.equal(isLineInReviewRange(range, old(24)), true);
  assert.equal(isLineInReviewRange(range, old(25)), false);
  assert.equal(isLineInReviewRange(range, current(20)), false);
  assert.equal(rangeBetween(old(24), current(18)), undefined);
  assert.equal(rangeBetween(old(0), old(18)), undefined);
});

test("touch endpoints, Shift-click and keyboard extension preserve the side and original anchor", () => {
  const first = selectReviewEndpoint(undefined, current(9), { touch: true });
  assert.ok(first);
  assert.equal(first.awaitingTouchEnd, true);
  assert.equal(selectReviewEndpoint(first, old(3), { touch: true }), first);
  const second = selectReviewEndpoint(first, current(4), { touch: true });
  assert.ok(second);
  assert.equal(second.awaitingTouchEnd, false);
  assert.deepEqual(rangeBetween(second.anchor, second.focus), { side: "new", start: 4, end: 9 });

  const extended = selectReviewEndpoint(second, current(12), { extend: true });
  assert.ok(extended);
  assert.deepEqual(rangeBetween(extended.anchor, extended.focus), { side: "new", start: 9, end: 12 });
  assert.equal(selectReviewEndpoint(extended, old(1), { extend: true }), extended);
});

test("both fallback bounds validate before a restored range is returned", () => {
  const valid = ({ line }: ReviewLinePosition) => line >= 3 && line <= 100;
  assert.deepEqual(parseReviewRange("old", " 10 ", "3", valid), { side: "old", start: 3, end: 10 });
  for (const [first, second] of [["0", "9"], ["9", "101"], ["1e1", "9"], ["9", "-1"], ["", "9"], ["99999999999999999", "9"]]) {
    assert.equal(parseReviewRange("old", first, second, valid), undefined);
  }
});

test("the immediate touch fallback can suppress only the accompanying pointer press", () => {
  assert.equal(isFollowUpPointerPress(undefined, 300, { pointerType: "touch", detail: 1 }), false);
  assert.equal(isFollowUpPointerPress(250, 300, { pointerType: "touch", detail: 1 }), true);
  assert.equal(isFollowUpPointerPress(250, 300, { detail: 1 }), true);
  assert.equal(isFollowUpPointerPress(250, 300, { pointerType: "keyboard", detail: 0 }), false);
  assert.equal(isFollowUpPointerPress(250, 300, { detail: 0 }), false);
  assert.equal(isFollowUpPointerPress(250, 900, { pointerType: "touch", detail: 1 }), false);
});

test("range edge scrolling uses the active editor viewport and caps the step", () => {
  assert.equal(reviewRangeScrollDelta(150, 100, 200), 0);
  assert.equal(reviewRangeScrollDelta(100, 100, 200), -16);
  assert.equal(reviewRangeScrollDelta(200, 100, 200), 16);
  assert.equal(reviewRangeScrollDelta(50, 100, 200), -16);
});
