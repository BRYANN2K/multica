// A web page is never moved in the document, which would reload it: it is drawn
// over the place the page keeps for it, and follows that place.

import { useLayoutEffect, useState, type CSSProperties } from "react";

/** Where `element` stands in the panes' stage; null while it is not on screen. */
export function useSlotStyle(element: HTMLElement | null): CSSProperties | null {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const stage = element?.closest("[data-pane-stage]");
    if (!element || !stage) {
      setRect(null);
      return;
    }
    const measure = () => {
      const at = element.getBoundingClientRect();
      const from = stage.getBoundingClientRect();
      const next =
        at.width < 2 || at.height < 2
          ? null
          : {
              left: Math.round(at.left - from.left),
              top: Math.round(at.top - from.top),
              width: Math.round(at.width),
              height: Math.round(at.height),
            };
      setRect((was) =>
        was && next && was.left === next.left && was.top === next.top && was.width === next.width && was.height === next.height
          ? was
          : next,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // Every box between the two: one that grows beside or above moves the place
    // without resizing it.
    const observer = new ResizeObserver(measure);
    for (let box: Element | null = element; box && box !== stage; box = box.parentElement) {
      observer.observe(box);
      for (const beside of box.parentElement?.children ?? []) observer.observe(beside);
    }
    observer.observe(stage);
    return () => observer.disconnect();
  }, [element]);
  return rect && { ...rect, right: "auto", bottom: "auto" };
}
