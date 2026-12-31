"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from "react";
import { useSortable, defaultAnimateLayoutChanges, type AnimateLayoutChanges } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

// A row that registers with drag and drop makes every other row render again,
// too much to pay for each row that crosses the screen. So it waits for the
// scroll to end, and nothing is lost: a row on the move cannot be picked up.
const QUIET_MS = 150;
let scrolledAt = -Infinity;
if (typeof document !== "undefined") {
  document.addEventListener("scroll", () => (scrolledAt = performance.now()), { capture: true, passive: true });
}

/** True once nothing has scrolled for a moment, and at once while `now`. */
export function useQuietSinceMount(now: boolean): boolean {
  const [quiet, setQuiet] = useState(() => performance.now() - scrolledAt > QUIET_MS);
  useEffect(() => {
    if (quiet) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      if (performance.now() - scrolledAt > QUIET_MS) setQuiet(true);
      else timer = setTimeout(look, QUIET_MS);
    };
    timer = setTimeout(look, QUIET_MS);
    return () => clearTimeout(timer);
  }, [quiet]);
  return quiet || now;
}

export interface RowSorting {
  style: CSSProperties;
  props: Record<string, unknown>;
  isDragging: boolean;
}

const animateLayoutChanges: AnimateLayoutChanges = (args) => {
  const { isSorting, wasDragging } = args;
  if (isSorting || wasDragging) return false;
  return defaultAnimateLayoutChanges(args);
};

/**
 * The drag and drop of one row, beside it and not around it, so that joining
 * later does not mount the row again. Memoised: what it hands up renders its
 * parent, which must not render it again.
 */
export const RowSortingBinding = memo(function RowSortingBinding({ id, status, disableSorting, node, onChange }: {
  id: string;
  status: string;
  disableSorting?: boolean;
  node: HTMLElement | null;
  onChange: (sorting: RowSorting | null) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    data: { status },
    animateLayoutChanges,
    disabled: disableSorting ? { droppable: true } : undefined,
  });
  const moved = CSS.Transform.toString(transform);
  const style = useMemo(() => ({ transform: moved, transition }), [moved, transition]);
  const props = useMemo(() => ({ ...attributes, ...listeners }), [attributes, listeners]);
  useLayoutEffect(() => setNodeRef(node), [node, setNodeRef]);
  useLayoutEffect(() => onChange({ style, props, isDragging }), [style, props, isDragging, onChange]);
  useLayoutEffect(() => () => onChange(null), [onChange]);
  return null;
});
