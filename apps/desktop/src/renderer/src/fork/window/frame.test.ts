import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWindowStore } from "@multica/core/window";
import { setHomeLeads } from "@/stores/home-url";
import { useTabStore } from "@/stores/tab-store";
import { closeBeside, goMode, putBeside, useBesideReturn, useBesideTab, useModeMemory, useSideList } from "./frame";
import { closeFocusedTool } from "./keys";
import { useFrameStore } from "./store";

const group = () => useTabStore.getState().byWorkspace.acme!;
const front = () => group().tabs.find((tab) => tab.id === group().activeTabId)!;
const open = (url: string) => act(() => void useTabStore.getState().openTab(url, "", { activate: true }));

beforeEach(() => {
  localStorage.clear();
  useFrameStore.setState({ places: {}, side: {}, beside: {}, besideWidth: {}, panelSheet: false });
  useWindowStore.setState({ enabled: true });
  useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {} });
  useTabStore.getState().switchWorkspace("acme", "/acme/issues");
  // The frame only runs in the full window, where a tool never takes a page's place.
  setHomeLeads(true);
  useTabStore.getState().setWindowed(true);
});

afterEach(() => setHomeLeads(false));

describe("mode memory", () => {
  it("goes back to where the mode was left, and to its first page when already there", () => {
    renderHook(() => useModeMemory());
    open("/acme/issues/AC-1");
    act(() => goMode("talk"));
    expect(front().url).toBe("/acme/chat");

    act(() => goMode("tasks"));
    expect(front().url).toBe("/acme/issues/AC-1");

    act(() => goMode("tasks"));
    expect(front().url).toBe("/acme/factory");
  });

  it("opens the home of a mode that was never visited", () => {
    renderHook(() => useModeMemory());
    open("/acme/chat");
    act(() => goMode("review"));
    expect(front().url).toBe("/acme/review");
  });

  it("leaves a terminal tab where it is", () => {
    renderHook(() => useModeMemory());
    open("/acme/terminal/t1");
    act(() => goMode("talk"));
    expect(front().url).toBe("/acme/chat");
    expect(group().tabs.some((tab) => tab.url === "/acme/terminal/t1")).toBe(true);
  });
});

describe("beside", () => {
  it("moves the tab out of the center, and back when it is looked at", () => {
    const beside = renderHook(() => {
      useBesideReturn();
      return useBesideTab();
    });
    open("/acme/terminal/t1");
    const terminal = front().id;

    act(() => putBeside(terminal));
    expect(front().url).toBe("/acme/issues");
    expect(beside.result.current?.id).toBe(terminal);

    act(() => useTabStore.getState().setActiveTab(terminal));
    expect(beside.result.current).toBeNull();
    expect(useFrameStore.getState().beside).toEqual({});
  });

  it("gives the center back to the page when the only tool leaves it", () => {
    act(() => useTabStore.getState().navigateActiveSession("/acme/terminal/t1"));
    act(() => putBeside(front().id));
    expect(front().url).toBe("/acme/issues");
    expect(group().tabs).toHaveLength(2);
    act(() => closeBeside());
    expect(useFrameStore.getState().beside).toEqual({});
  });

  it("refuses a page of the workspace", () => {
    act(() => putBeside(front().id));
    expect(useFrameStore.getState().beside).toEqual({});
  });
});

describe("side list", () => {
  it("starts open on a board too, and keeps the choice per mode", () => {
    const side = renderHook(() => useSideList());
    expect(side.result.current[0]).toBe(true);
    open("/acme/chat");
    expect(side.result.current[0]).toBe(true);

    act(() => side.result.current[1](false));
    open("/acme/issues/AC-1");
    expect(side.result.current[0]).toBe(true);
    open("/acme/chat");
    expect(side.result.current[0]).toBe(false);
  });
});

describe("side list beside a second column", () => {
  it("starts closed where settings or documents would be left too little room, and opens on demand", () => {
    // A 1050 px window: wide enough for a plain page, not for two columns.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: Number(/max-width: (\d+)px/.exec(query)![1]) >= 1050,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    open("/acme/inbox");
    const side = renderHook(() => useSideList());
    expect(side.result.current[0]).toBe(true);

    for (const url of ["/acme/settings", "/acme/runtimes", "/acme/docs/d1"]) {
      open(url);
      expect(side.result.current[0]).toBe(false);
    }
    act(() => side.result.current[1](true));
    expect(side.result.current[0]).toBe(true);
    open("/acme/usage");
    expect(side.result.current[0]).toBe(false);
    expect(useFrameStore.getState().side).toEqual({});
    vi.unstubAllGlobals();
  });
});

describe("Cmd+W", () => {
  it("closes the tool in front, and then nothing: never the page", () => {
    open("/acme/inbox");
    open("/acme/terminal/t1");
    act(() => closeFocusedTool());
    expect(front().url).toBe("/acme/inbox");

    const before = group().tabs;
    act(() => closeFocusedTool());
    expect(group().tabs).toBe(before);
    expect(front().url).toBe("/acme/inbox");
  });
});
