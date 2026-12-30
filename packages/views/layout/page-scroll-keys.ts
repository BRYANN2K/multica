"use client";

import { useEffect } from "react";
import { getShortcutPlatform, isEditableShortcutTarget, isPortalLayerShortcutTarget, isShortcutRecorderTarget } from "@multica/core/shortcuts";
import { isImeComposing } from "@multica/core/utils";

/** What a page key leaves on screen of what was there, so the eye finds its line. */
const PAGE_OVERLAP = 0.1;
/** A list that draws its rows as they come changes its height on the way. */
const SETTLE_FRAMES = 20;

const ends = new WeakMap<Element, () => void>();

/** A page with its own way to its end (a live conversation) says so here. */
export function useScrollToEnd(scroller: Element | null, toEnd: () => void): void {
  useEffect(() => {
    if (!scroller) return;
    ends.set(scroller, toEnd);
    return () => void ends.delete(scroller);
  }, [scroller, toEnd]);
}

type Move = "start" | "end" | "previous" | "next";

function moveOf(event: KeyboardEvent): Move | null {
  if (event.altKey || event.shiftKey || event.ctrlKey) return null;
  if (event.metaKey) {
    if (getShortcutPlatform() !== "macos") return null;
    return event.key === "ArrowUp" ? "start" : event.key === "ArrowDown" ? "end" : null;
  }
  switch (event.key) {
    case "Home": return "start";
    case "End": return "end";
    case "PageUp": return "previous";
    case "PageDown": return "next";
    default: return null;
  }
}

function scrolls(element: Element): element is HTMLElement {
  if (!(element instanceof HTMLElement) || element.scrollHeight <= element.clientHeight + 1) return false;
  return /auto|scroll/.test(getComputedStyle(element).overflowY);
}

/** The scroller the person is in, else the largest one of the page in front. */
function scrollerFor(target: EventTarget | null): { element: HTMLElement; native: boolean } | null {
  for (let at = target instanceof Element ? target : null; at; at = at.parentElement) {
    if (scrolls(at)) return { element: at, native: true };
  }
  let best: HTMLElement | null = null;
  let bestArea = 0;
  for (const element of document.querySelectorAll("[data-tab-scroll-root]")) {
    if (!scrolls(element) || element.closest("[inert]")) continue;
    const { width, height } = element.getBoundingClientRect();
    if (width * height > bestArea) [best, bestArea] = [element, width * height];
  }
  return best && { element: best, native: false };
}

/**
 * Go in, as a click would: the next keys are then the page's own. A list that
 * follows its end learns from the key that the person took over.
 */
function enter(element: HTMLElement, event: KeyboardEvent): void {
  if (!element.hasAttribute("tabindex")) {
    element.tabIndex = -1;
    element.style.outline = "none";
  }
  element.focus({ preventScroll: true });
  element.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, code: event.code, metaKey: event.metaKey }));
}

function toEnd(element: HTMLElement): void {
  const own = ends.get(element);
  if (own) own();
  else settle(element, () => element.scrollHeight - element.clientHeight);
}

/** Go there, and again until the page stops moving under it. */
function settle(element: HTMLElement, goal: () => number): void {
  let frames = SETTLE_FRAMES;
  const step = () => {
    const moved = Math.abs(element.scrollTop - goal()) > 1;
    if (moved) element.scrollTop = goal();
    else if (frames < SETTLE_FRAMES) return;
    if (frames-- > 0) requestAnimationFrame(step);
  };
  step();
}

/**
 * Home, End, Page Up, Page Down, ⌘↑ and ⌘↓ move the page in front, whether or
 * not something in it has been clicked. A field, a menu and a dialog keep them.
 */
export function handlePageScrollKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || isImeComposing(event)) return;
  const move = moveOf(event);
  if (!move) return;
  if (isEditableShortcutTarget(event.target) || isPortalLayerShortcutTarget(event.target) || isShortcutRecorderTarget(event.target)) return;
  const scroller = scrollerFor(event.target);
  if (!scroller) return;
  const { element, native } = scroller;
  // The browser turns the pages of the one that has the focus. Its ends are
  // ours: it stops at the end of what is drawn.
  if (native && (move === "next" || move === "previous")) return;
  event.preventDefault();
  if (!native) enter(element, event);
  if (move === "end") toEnd(element);
  else if (move === "start") settle(element, () => 0);
  else element.scrollTop += (move === "next" ? 1 : -1) * element.clientHeight * (1 - PAGE_OVERLAP);
}

export function usePageScrollKeys(): void {
  useEffect(() => {
    document.addEventListener("keydown", handlePageScrollKey);
    return () => document.removeEventListener("keydown", handlePageScrollKey);
  }, []);
}
