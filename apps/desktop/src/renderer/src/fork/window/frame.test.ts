import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWindowStore } from "@multica/core/window";
import { useTabStore } from "@/stores/tab-store";
import { closeBeside, goMode, putBeside, useBesideReturn, useBesideTab, useModeMemory, useSideList } from "./frame";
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
});

describe("mode memory", () => {
  it("goes back to where the mode was left, and to its first page when already there", () => {
    renderHook(() => useModeMemory());
    open("/acme/issues/AC-1");
    act(() => goMode("talk"));
    expect(front().url).toBe("/acme/chat");

    act(() => goMode("tasks"));
    expect(front().url).toBe("/acme/issues/AC-1");

    act(() => goMode("tasks"));
    expect(front().url).toBe("/acme/issues");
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

  it("opens the board when there is no other tab", () => {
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
  it("starts closed on a board, open elsewhere, and keeps the choice per mode", () => {
    const side = renderHook(() => useSideList());
    expect(side.result.current[0]).toBe(false);
    open("/acme/chat");
    expect(side.result.current[0]).toBe(true);

    act(() => side.result.current[1](false));
    open("/acme/issues/AC-1");
    expect(side.result.current[0]).toBe(true);
    open("/acme/chat");
    expect(side.result.current[0]).toBe(false);
  });
});
