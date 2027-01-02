"use client";

import { useEffect, useRef, type MutableRefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

/**
 * A long list of rows of one height, each marked with `data-row-key`. Only those
 * in view are drawn, the selected one is kept in sight, and the focus follows it
 * when the keys moved it (`focus`).
 */
export function useRowList({
  keys,
  height,
  selected,
  focus,
  inside = "",
}: {
  keys: readonly string[];
  height: number;
  selected: string | null;
  focus: MutableRefObject<boolean>;
  /** What takes the focus inside the row, when it is not the row itself. */
  inside?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: keys.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    getItemKey: (i) => keys[i]!,
    overscan: 8,
    initialRect: { width: 320, height: 700 },
  });
  const at = selected === null ? -1 : keys.indexOf(selected);
  useEffect(() => {
    if (at >= 0) list.scrollToIndex(at, { align: "auto" });
  }, [at, list]);
  useEffect(() => {
    if (!focus.current || !selected) return;
    const row = scroller.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(selected)}"] ${inside}`.trim());
    if (!row) return;
    focus.current = false;
    row.focus({ preventScroll: true });
  });
  return { scroller, list };
}
