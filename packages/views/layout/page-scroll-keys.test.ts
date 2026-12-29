import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { configureShortcutPlatform } from "@multica/core/shortcuts";
import { usePageScrollKeys, useScrollToEnd } from "./page-scroll-keys";

function scroller(name: string, { width = 500, height = 100, content = 1000 } = {}): HTMLElement {
  const element = document.createElement("div");
  element.setAttribute("data-tab-scroll-root", name);
  element.style.overflowY = "auto";
  Object.defineProperties(element, {
    clientHeight: { value: height },
    scrollHeight: { value: content, configurable: true },
    getBoundingClientRect: { value: () => ({ width, height }) },
  });
  document.body.append(element);
  return element;
}

const press = (key: string, target: Element = document.body, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  configureShortcutPlatform("macos");
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => (run(), 0));
  renderHook(() => usePageScrollKeys());
});
afterEach(() => {
  configureShortcutPlatform(null);
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("moves the largest page in front without a click first", () => {
  scroller("side", { width: 200 });
  const main = scroller("main");
  press("PageDown");
  expect(main.scrollTop).toBe(90);
  expect(document.activeElement).toBe(main);
  press("PageUp");
  expect(main.scrollTop).toBe(0);
  main.blur();
  press("ArrowDown", document.body, { metaKey: true });
  expect(main.scrollTop).toBe(900);
  press("ArrowUp", document.body, { metaKey: true });
  expect(main.scrollTop).toBe(0);
});

it("reaches the end of a page that gets longer on the way", () => {
  const main = scroller("main");
  let content = 1000;
  Object.defineProperty(main, "scrollHeight", { get: () => (content = Math.min(content + 500, 3000)) });
  press("End");
  expect(main.scrollTop).toBe(2900);
});

it("uses the page's own way to its end, also once inside it", () => {
  const main = scroller("main");
  const toEnd = vi.fn();
  renderHook(() => useScrollToEnd(main, toEnd));
  press("End");
  press("End", main);
  expect(toEnd).toHaveBeenCalledTimes(2);
  // The rest is the browser's own once the page has the focus.
  expect(press("PageDown", main)).toBe(false);
});

it("leaves the keys to a field, a dialog, a shortcut of its own, and other modifiers", () => {
  const main = scroller("main");
  const field = document.body.appendChild(document.createElement("textarea"));
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("role", "dialog");
  expect(press("End", field)).toBe(false);
  expect(press("End", dialog)).toBe(false);
  expect(press("End", document.body, { shiftKey: true })).toBe(false);
  configureShortcutPlatform("windows");
  expect(press("ArrowDown", document.body, { metaKey: true })).toBe(false);
  expect(main.scrollTop).toBe(0);
});
