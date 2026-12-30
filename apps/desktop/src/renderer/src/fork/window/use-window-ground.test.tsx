import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useAppearanceStore } from "@multica/core/appearance";
import { useWindowStore } from "@multica/core/window";

const platform = vi.hoisted(() => ({ value: "macos" }));
vi.mock("@multica/core/shortcuts", async (original) => ({
  ...(await original<object>()),
  getShortcutPlatform: () => platform.value,
}));

import { useWindowGround } from "./use-window-ground";

const root = document.documentElement;
const glass = vi.fn();

beforeEach(() => {
  platform.value = "macos";
  glass.mockClear();
  Object.assign(window, { desktopAPI: { setWindowGlass: glass } });
  useAppearanceStore.setState({ highContrast: false });
  useWindowStore.setState({ ground: "night", glass: { night: 34, desktop: 60 } });
});

it("paints the night with the chosen amount, and leaves nothing behind", () => {
  const hook = renderHook(() => useWindowGround(true));
  expect(root.getAttribute("data-window-ground")).toBe("night");
  expect(root.style.getPropertyValue("--window-glass")).toBe("0.34");
  act(() => useWindowStore.getState().setGlass("night", 50));
  expect(root.style.getPropertyValue("--window-glass")).toBe("0.5");
  hook.unmount();
  expect(root.hasAttribute("data-window-ground")).toBe(false);
  expect(root.style.getPropertyValue("--window-glass")).toBe("");
  expect(glass).not.toHaveBeenCalled();
});

it("asks for the system's glass only while the desktop is shown", () => {
  useWindowStore.setState({ ground: "desktop" });
  renderHook(() => useWindowGround(true));
  expect(glass).toHaveBeenLastCalledWith(true);
  expect(root.style.getPropertyValue("--window-glass")).toBe("0.6");
  act(() => useWindowStore.setState({ ground: "plain" }));
  expect(glass).toHaveBeenLastCalledWith(false);
  expect(root.hasAttribute("data-window-ground")).toBe(false);
});

it("stays plain in high contrast and outside the full window", () => {
  const hook = renderHook(({ framed }) => useWindowGround(framed), { initialProps: { framed: false } });
  expect(root.hasAttribute("data-window-ground")).toBe(false);
  hook.rerender({ framed: true });
  expect(root.hasAttribute("data-window-ground")).toBe(true);
  act(() => useAppearanceStore.setState({ highContrast: true }));
  expect(root.hasAttribute("data-window-ground")).toBe(false);
});

it("paints the night where the system cannot lend its desktop", () => {
  platform.value = "linux";
  useWindowStore.setState({ ground: "desktop" });
  renderHook(() => useWindowGround(true));
  expect(root.getAttribute("data-window-ground")).toBe("night");
  expect(glass).not.toHaveBeenCalled();
});
