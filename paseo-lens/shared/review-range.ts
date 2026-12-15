export type ReviewLineSide = "old" | "new";
export type ReviewLinePosition = { side: ReviewLineSide; line: number };
export type ReviewLineRange = { side: ReviewLineSide; start: number; end: number };
export type ReviewRangeSelection = { anchor: ReviewLinePosition; focus: ReviewLinePosition; awaitingTouchEnd: boolean };

export function rangeBetween(anchor: ReviewLinePosition, focus: ReviewLinePosition): ReviewLineRange | undefined {
  if (anchor.side !== focus.side || !validReviewLine(anchor.line) || !validReviewLine(focus.line)) return undefined;
  return { side: anchor.side, start: Math.min(anchor.line, focus.line), end: Math.max(anchor.line, focus.line) };
}

export function selectReviewEndpoint(
  current: ReviewRangeSelection | undefined,
  position: ReviewLinePosition,
  { extend = false, touch = false }: { extend?: boolean; touch?: boolean } = {},
): ReviewRangeSelection | undefined {
  if (!validReviewLine(position.line)) return current;
  const extending = current && (extend || (touch && current.awaitingTouchEnd));
  if (extending) {
    if (current.anchor.side !== position.side) return current;
    return { anchor: current.anchor, focus: position, awaitingTouchEnd: false };
  }
  return { anchor: position, focus: position, awaitingTouchEnd: touch };
}

export function isLineInReviewRange(range: ReviewLineRange | undefined, position: ReviewLinePosition): boolean {
  return range?.side === position.side && range.start <= position.line && position.line <= range.end;
}

export function parseReviewRange(
  side: ReviewLineSide, startText: string, endText: string, isSelectable: (position: ReviewLinePosition) => boolean,
): ReviewLineRange | undefined {
  const start = startText.trim();
  const end = endText.trim();
  if (!/^\d+$/.test(start) || !/^\d+$/.test(end)) return undefined;
  const anchor = { side, line: Number(start) };
  const focus = { side, line: Number(end) };
  const range = rangeBetween(anchor, focus);
  return range && isSelectable(anchor) && isSelectable(focus) ? range : undefined;
}

export function reviewRangeScrollDelta(y: number, top: number, bottom: number): number {
  const edge = Math.min(36, (bottom - top) / 2);
  if (edge <= 0) return 0;
  if (y < top + edge) return -Math.min(16, Math.ceil((top + edge - y) * 16 / edge));
  if (y > bottom - edge) return Math.min(16, Math.ceil((y - bottom + edge) * 16 / edge));
  return 0;
}

export function isFollowUpPointerPress(
  handledAt: number | undefined, time: number, press: { pointerType?: string; detail?: number },
): boolean {
  if (handledAt === undefined || time < handledAt || time - handledAt > 600) return false;
  return press.pointerType !== "keyboard" && !(press.detail === 0 && !press.pointerType);
}

function validReviewLine(line: number): boolean {
  return Number.isSafeInteger(line) && line > 0;
}
