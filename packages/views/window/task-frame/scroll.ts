import type { KeyboardEvent, WheelEvent } from "react";

/** The index an arrow, Home or End moves to; null for any other key. */
export function arrowTarget(event: KeyboardEvent, index: number, count: number): number | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  switch (event.key) {
    case "ArrowLeft":
      return Math.max(0, index - 1);
    case "ArrowRight":
      return Math.min(count - 1, index + 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** A mouse wheel has one axis: over a row that scrolls sideways, it moves along it. */
export function wheelSideways(event: WheelEvent<HTMLElement>) {
  if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY;
}
