import { useEffect, useId, useRef, useState } from "react";
import { Platform, type GestureResponderEvent, type PointerEvent, type View, type ViewStyle } from "react-native";
import {
  isFollowUpPointerPress, rangeBetween, selectReviewEndpoint,
  type ReviewLinePosition, type ReviewLineRange, type ReviewLineSide, type ReviewRangeSelection,
} from "../shared/review-range";

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };
type DomElement = {
  closest(selector: string): DomElement | null;
  getAttribute(name: string): string | null;
  setPointerCapture?(pointerId: number): void;
};

type NativeRow = {
  positions: ReviewLinePosition[];
  node: View | null;
  box?: Box;
  ref(node: View | null): void;
};

type Gesture = {
  id: number | string;
  anchor: ReviewLinePosition;
  previous?: ReviewRangeSelection;
  point?: Point;
};

const MARKER = "data-paseo-lens-range";

export function useReviewRange({
  onChange, scrollAtEdge, onGestureActive,
}: {
  onChange?(range: ReviewLineRange | undefined): void;
  scrollAtEdge?(point: Point): boolean;
  onGestureActive?(active: boolean): void;
} = {}) {
  const scope = useId();
  const [range, setRange] = useState<ReviewLineRange>();
  const [dragging, setDragging] = useState(false);
  const selection = useRef<ReviewRangeSelection>(undefined);
  const gesture = useRef<Gesture>(undefined);
  const nativeRows = useRef(new Map<string, NativeRow>());
  const scrollOffset = useRef(0);
  const animation = useRef<number>(undefined);
  const handledHandle = useRef<{ key: string; time: number }>(undefined);
  const handledComment = useRef<number>(undefined);

  useEffect(() => stopAnimation, []);

  function publish(next: ReviewRangeSelection | undefined) {
    if (next === selection.current) return;
    const before = selection.current && rangeBetween(selection.current.anchor, selection.current.focus);
    selection.current = next;
    const value = next && rangeBetween(next.anchor, next.focus);
    if (before?.side === value?.side && before?.start === value?.start && before?.end === value?.end) return;
    setRange(value);
    onChange?.(value);
  }

  function select(position: ReviewLinePosition, options: { extend?: boolean; touch?: boolean } = {}) {
    publish(selectReviewEndpoint(selection.current, position, options));
  }

  function restore(value?: ReviewLineRange) {
    if (!value) {
      publish(undefined);
      return;
    }
    const anchor = { side: value.side, line: value.start };
    const focus = { side: value.side, line: value.end };
    if (rangeBetween(anchor, focus)) publish({ anchor, focus, awaitingTouchEnd: false });
  }

  function begin(id: Gesture["id"], position: ReviewLinePosition, point: Point, extend: boolean, touch: boolean) {
    if (gesture.current) return;
    const previous = selection.current;
    const next = selectReviewEndpoint(previous, position, { extend, touch });
    if (!next || next === previous) return;
    gesture.current = { id, anchor: next.anchor, previous, point };
    onGestureActive?.(true);
    setDragging(true);
    publish(next);
  }

  function move(id: Gesture["id"], point: Point) {
    const active = gesture.current;
    if (!active || active.id !== id) return;
    active.point = point;
    updateEndpoint(active, point);
    if (scrollAtEdge && animation.current === undefined) {
      animation.current = requestAnimationFrame(scrollFrame);
    }
  }

  function updateEndpoint(active: Gesture, point: Point) {
    const side = active.anchor.side;
    const endpoint = Platform.OS === "web"
      ? webPosition(scope, point, side)
      : nativePosition(nativeRows.current.values(), point, side, scrollOffset.current);
    if (!endpoint || endpoint.line === selection.current?.focus.line) return;
    publish({ anchor: active.anchor, focus: endpoint, awaitingTouchEnd: false });
  }

  function scrollFrame() {
    animation.current = undefined;
    const active = gesture.current;
    const point = active?.point;
    if (!active || !point || !scrollAtEdge?.(point)) return;
    updateEndpoint(active, point);
    animation.current = requestAnimationFrame(scrollFrame);
  }

  function stopAnimation() {
    if (animation.current !== undefined) cancelAnimationFrame(animation.current);
    animation.current = undefined;
  }

  function end(id: Gesture["id"], point?: Point, cancel = false) {
    const active = gesture.current;
    if (!active || active.id !== id) return;
    if (point) updateEndpoint(active, point);
    gesture.current = undefined;
    stopAnimation();
    onGestureActive?.(false);
    setDragging(false);
    if (cancel) publish(active.previous);
  }

  function measure(row: NativeRow) {
    const node = row.node;
    node?.measure((_left, _top, width, height, x, y) => {
      if (node !== row.node || !width || !height) return;
      row.box = { x, y: y + scrollOffset.current, width, height };
    });
  }

  function rowProps(position: ReviewLinePosition, alternate?: ReviewLinePosition) {
    const positions = alternate ? [position, alternate] : [position];
    const key = positions.map(lineKey).join(":");
    if (Platform.OS === "web") {
      return { dataSet: { paseoLensRange: [scope, ...positions.map(lineKey)].join("|") } };
    }
    let row = nativeRows.current.get(key);
    if (!row) {
      const entry: NativeRow = {
        positions,
        node: null,
        ref(node) {
          entry.node = node;
          entry.box = undefined;
          if (node) measure(entry);
        },
      };
      nativeRows.current.set(key, entry);
      row = entry;
    }
    const measured = row;
    return { ref: measured.ref, collapsable: false, onLayout: () => measure(measured) };
  }

  function handleProps(position: ReviewLinePosition) {
    const key = lineKey(position);
    if (Platform.OS === "web") {
      return {
        onPress(event: GestureResponderEvent) {
          event.stopPropagation();
          const handledAt = handledHandle.current?.key === key ? handledHandle.current.time : undefined;
          if (!isFollowUpPointerPress(handledAt, Date.now(), pressOrigin(event))) select(position);
        },
        onPointerDown(event: PointerEvent) {
          const pointer = event.nativeEvent;
          if (pointer.button !== 0 || gesture.current) return;
          event.stopPropagation();
          event.preventDefault();
          handledHandle.current = { key, time: Date.now() };
          begin(pointer.pointerId, position, webPoint(event), pointer.shiftKey, pointer.pointerType === "touch");
          const target = event.currentTarget as unknown as DomElement;
          target.setPointerCapture?.(pointer.pointerId);
        },
        onPointerMove: (event: PointerEvent) => move(event.nativeEvent.pointerId, webPoint(event)),
        onPointerUp(event: PointerEvent) {
          if (gesture.current?.id !== event.nativeEvent.pointerId) return;
          event.stopPropagation();
          handledHandle.current = { key, time: Date.now() };
          end(event.nativeEvent.pointerId, webPoint(event));
        },
        onPointerCancel: (event: PointerEvent) => end(event.nativeEvent.pointerId, undefined, true),
      };
    }
    const startTouch = (event: GestureResponderEvent) => {
      if (gesture.current) return;
      for (const row of nativeRows.current.values()) measure(row);
      begin(event.nativeEvent.identifier, position, nativePoint(event), false, true);
    };
    return {
      onStartShouldSetResponderCapture: () => true,
      onResponderTerminationRequest: () => false,
      onTouchStart: startTouch,
      onTouchMove: (event: GestureResponderEvent) => move(event.nativeEvent.identifier, nativePoint(event)),
      onTouchEnd: (event: GestureResponderEvent) => end(event.nativeEvent.identifier, nativePoint(event)),
      onTouchCancel: (event: GestureResponderEvent) => end(event.nativeEvent.identifier, undefined, true),
      onResponderGrant: startTouch,
      onResponderMove: (event: GestureResponderEvent) => move(event.nativeEvent.identifier, nativePoint(event)),
      onResponderRelease(event: GestureResponderEvent) {
        end(event.nativeEvent.identifier, nativePoint(event));
      },
      onResponderTerminate: (event: GestureResponderEvent) => end(event.nativeEvent.identifier, undefined, true),
    };
  }

  function commentButtonProps(open: () => void) {
    return {
      onPress(event: GestureResponderEvent) {
        if (selection.current && !isFollowUpPointerPress(handledComment.current, Date.now(), pressOrigin(event))) open();
      },
      onPointerUp: Platform.OS === "web" ? (event: PointerEvent) => {
        // Mobile browsers can suppress the first synthetic click after a drag.
        if (event.nativeEvent.pointerType !== "touch" || gesture.current || !selection.current) return;
        handledComment.current = Date.now();
        open();
      } : undefined,
    };
  }

  function onScrollOffset(offset: number) {
    scrollOffset.current = offset;
    const active = gesture.current;
    if (Platform.OS !== "web" && active?.point) updateEndpoint(active, active.point);
  }

  return {
    range, dragging, select, restore, clear: () => restore(), extend: (position: ReviewLinePosition) => select(position, { extend: true }),
    rowProps, handleProps, commentButtonProps, onScrollOffset,
  };
}

function pressOrigin(event: GestureResponderEvent): { pointerType?: string; detail?: number } {
  return event.nativeEvent as typeof event.nativeEvent & { pointerType?: string; detail?: number };
}

// The handle owns touch gestures, while the rest of the diff keeps normal scrolling.
export const reviewRangeHandleStyle: ViewStyle = Platform.OS === "web"
  ? { touchAction: "none", userSelect: "none" } as ViewStyle
  : {};

function lineKey({ side, line }: ReviewLinePosition): string {
  return `${side}:${line}`;
}

function webPoint(event: PointerEvent): Point {
  return { x: event.nativeEvent.clientX, y: event.nativeEvent.clientY };
}

function nativePoint(event: GestureResponderEvent): Point {
  return { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
}

function webPosition(scope: string, point: Point, side: ReviewLineSide): ReviewLinePosition | undefined {
  const root = globalThis as typeof globalThis & { document?: { elementFromPoint(x: number, y: number): DomElement | null } };
  const hit = root.document?.elementFromPoint(point.x, point.y)?.closest(`[${MARKER}]`);
  const [owner, ...positions] = hit?.getAttribute(MARKER)?.split("|") ?? [];
  if (owner !== scope) return undefined;
  const position = positions.find((value) => value.startsWith(`${side}:`));
  return position ? { side, line: Number(position.slice(side.length + 1)) } : undefined;
}

function nativePosition(
  rows: Iterable<NativeRow>, point: Point, side: ReviewLineSide, scrollOffset: number,
): ReviewLinePosition | undefined {
  const y = point.y + scrollOffset;
  for (const { positions, box } of rows) {
    if (!box || point.x < box.x || point.x >= box.x + box.width || y < box.y || y >= box.y + box.height) continue;
    const position = positions.find((candidate) => candidate.side === side);
    if (position) return position;
  }
  return undefined;
}
