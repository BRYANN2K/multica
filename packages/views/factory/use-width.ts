"use client";

import { useCallback, useState } from "react";

/** The width of an element, followed. Zero until it has been measured. */
export function useElementWidth(): [(node: HTMLElement | null) => (() => void) | void, number] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    setWidth(node.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Below this, a panel lies over the map instead of squeezing it. */
export const PANEL_OVERLAY_BELOW = 1000;
