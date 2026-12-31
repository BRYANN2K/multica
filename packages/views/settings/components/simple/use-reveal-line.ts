"use client";

import { useEffect, type RefObject } from "react";

/** A line named by its words, for the pages whose lines carry no anchor. */
export const ROW_PREFIX = "row:";

const WAIT_MS = 4000;
/** How long a line is held in view while what stands above it arrives. */
const HOLD_MS = 1200;
const FLASH_MS = 1600;

const plain = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase();

function lineNamed(area: Element, label: string): HTMLElement | null {
  const wanted = plain(label);
  let found: HTMLElement | null = null;
  for (const element of area.querySelectorAll<HTMLElement>("*")) {
    // The last match is the deepest one: the words themselves.
    if (plain(element.textContent) === wanted) found = element;
  }
  return found && (found.closest<HTMLElement>("[data-settings-row]") ?? found.parentElement);
}

export function findLine(
  root: HTMLElement,
  block: string,
  anchor: string,
  anchorAttribute: string,
): HTMLElement | null {
  for (const area of root.querySelectorAll(`[data-settings-block="${CSS.escape(block)}"]`)) {
    const line = anchor.startsWith(ROW_PREFIX)
      ? lineNamed(area, anchor.slice(ROW_PREFIX.length))
      : area.querySelector<HTMLElement>(`[${anchorAttribute}="${CSS.escape(anchor)}"]`);
    if (line) return line;
  }
  return null;
}

/**
 * Brings the addressed line into view and lights it once. Without a line, the
 * block's top. The person's own scroll or key ends it at once.
 */
export function useRevealLine(
  root: RefObject<HTMLElement | null>,
  {
    block,
    atTop,
    anchor,
    anchorAttribute,
    smooth,
  }: { block: string | null; atTop: boolean; anchor: string | null; anchorAttribute: string; smooth: boolean },
) {
  useEffect(() => {
    const page = root.current;
    if (!page || !block || (!anchor && atTop)) return;
    let frame = 0;
    let line: HTMLElement | null = null;
    let observer: ResizeObserver | null = null;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const startedAt = Date.now();

    const release = () => {
      observer?.disconnect();
      observer = null;
      cancelAnimationFrame(frame);
    };
    const show = (target: HTMLElement) =>
      target.scrollIntoView?.({ block: anchor ? "center" : "start", behavior: smooth ? "smooth" : "auto" });

    const find = () => {
      const target = anchor
        ? findLine(page, block, anchor, anchorAttribute)
        : page.querySelector<HTMLElement>(`[data-settings-block="${CSS.escape(block)}"]`);
      // A line that does not exist here leaves its block in view.
      const late = Date.now() - startedAt >= WAIT_MS;
      const found = target ?? (late ? page.querySelector<HTMLElement>(`[data-settings-block="${CSS.escape(block)}"]`) : null);
      if (!found) {
        if (!late) frame = requestAnimationFrame(find);
        return;
      }
      line = found;
      show(found);
      if (anchor && target) {
        found.setAttribute("data-flash", "true");
        timers.push(setTimeout(() => found.removeAttribute("data-flash"), FLASH_MS));
      }
      if (typeof ResizeObserver === "undefined") return;
      observer = new ResizeObserver(() => line && show(line));
      observer.observe(page);
      timers.push(setTimeout(release, HOLD_MS));
    };
    frame = requestAnimationFrame(find);

    const hands = ["wheel", "pointerdown", "keydown"] as const;
    for (const event of hands) window.addEventListener(event, release, { capture: true, passive: true });
    return () => {
      release();
      for (const timer of timers) clearTimeout(timer);
      line?.removeAttribute("data-flash");
      for (const event of hands) window.removeEventListener(event, release, { capture: true });
    };
  }, [root, block, atTop, anchor, anchorAttribute, smooth]);
}
