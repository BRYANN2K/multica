// The home's tab, its sides and the moves to and from it: the part that goes
// with the tab strip and the mode switch.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { usePlaceStore, useWindowStore } from "@multica/core/window";
import { closesWindow, setHomeLeads, visibleTabs } from "@/stores/home-url";
import { mergePersistedTabs, useTabStore } from "@/stores/tab-store";
import { goMode, toggleRightPanel, usePanelOpen, useSideList } from "./frame";
import { goHome, routeHome } from "./home";
import { useFrameStore } from "./store";

// The app registers the chat store when it starts.
vi.mock("@multica/core/chat", () => ({ useChatStore: { getState: () => ({}) } }));

const HOME = "/acme/chat?home=1";
const group = () => useTabStore.getState().byWorkspace.acme!;
const front = () => group().tabs.find((tab) => tab.id === group().activeTabId)!;
const urls = () => visibleTabs(group().tabs).map((tab) => tab.url);

beforeEach(() => {
  localStorage.clear();
  setHomeLeads(true);
  useFrameStore.setState({ places: {}, side: {}, beside: {}, homePanel: false, filesAtHome: false, otherFiles: false });
  useWindowStore.setState({ enabled: true, panelOpen: true });
  usePlaceStore.setState({ phase: "off" });
  useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {}, closedTabs: {} });
  useTabStore.getState().switchWorkspace("acme", "/acme/issues");
});

afterEach(() => {
  cleanup();
  setHomeLeads(false);
});

describe("home tab", () => {
  it("is made once, found again, and not shown in the strip", () => {
    goHome();
    const id = front().id;
    useTabStore.getState().setActiveTab(group().tabs[0]!.id);
    goHome();
    expect(front().id).toBe(id);
    expect(group().tabs).toHaveLength(2);
    expect(urls()).toEqual(["/acme/issues"]);
  });

  it("is never what opening the Chat page lands on", () => {
    goHome();
    useTabStore.getState().openTab("/acme/chat", "", { activate: true });
    expect(front().url).toBe("/acme/chat");
    expect(group().tabs).toHaveLength(3);
  });

  it("becomes a normal tab with its first message", () => {
    goHome();
    useTabStore.getState().navigateActiveSession("/acme/chat?session=s1", { replace: true });
    expect(urls()).toEqual(["/acme/issues", "/acme/chat?session=s1"]);
  });

  it("is where closing the last tab leads, and only from there does the window close", () => {
    expect(closesWindow(group())).toBe(false);
    useTabStore.getState().closeActiveTab();
    expect(front().url).toBe(HOME);
    expect(group().tabs).toHaveLength(1);
    expect(closesWindow(group())).toBe(true);
    expect(useTabStore.getState().closedTabs.acme?.map((tab) => tab.url)).toEqual(["/acme/issues"]);
  });

  it("comes back from the saved tabs as the home", () => {
    goHome();
    const { byWorkspace, activeWorkspaceSlug } = useTabStore.getState();
    const restored = mergePersistedTabs(
      JSON.parse(JSON.stringify({ byWorkspace, activeWorkspaceSlug })),
      { activeWorkspaceSlug: null, byWorkspace: {} },
    );
    const saved = (restored.byWorkspace as typeof byWorkspace).acme!;
    expect(saved.tabs.map((tab) => tab.resourceKey)).toEqual(["/acme/issues", HOME]);
  });

  it("takes a new chat asked from another page, and nothing else", () => {
    expect(routeHome("/acme/chat?session=s1")).toBe(false);
    expect(routeHome("/acme/chat")).toBe(false);
    expect(routeHome("/acme/chat?new=1")).toBe(true);
    expect(front().url).toBe(HOME);
    expect(routeHome("/acme/chat?agent=a1")).toBe(true);
    expect(front().url).toBe(`${HOME}&agent=a1`);
    expect(urls()).toEqual(["/acme/issues"]);

    setHomeLeads(false);
    expect(routeHome("/acme/chat?new=1")).toBe(false);
  });

  it("is not turned into the page one goes to from it", () => {
    goHome();
    act(() => goMode("talk"));
    expect(front().url).toBe("/acme/chat");
    expect(group().tabs.map((tab) => tab.url)).toContain(HOME);
    act(() => goMode("home"));
    expect(front().url).toBe(HOME);
  });
});

describe("sides on the home", () => {
  it("start closed whatever the discussions keep, and remember the home alone", () => {
    useFrameStore.getState().setSide("talk", true);
    const sides = renderHook(() => ({ side: useSideList(), panel: usePanelOpen() }));
    act(() => goHome());
    expect([sides.result.current.side[0], sides.result.current.panel]).toEqual([false, false]);

    act(() => sides.result.current.side[1](true));
    act(() => toggleRightPanel(false));
    expect([sides.result.current.side[0], sides.result.current.panel]).toEqual([true, true]);
    expect(useFrameStore.getState().side).toEqual({ talk: true, home: true });
    expect(useWindowStore.getState().panelOpen).toBe(true);
  });

  it("do not move until the app lands", () => {
    const sides = renderHook(() => ({ side: useSideList()[0], panel: usePanelOpen() }));
    act(() => goHome());
    act(() => usePlaceStore.getState().setPhase("leaving"));
    act(() => useTabStore.getState().navigateActiveSession("/acme/chat?session=s1", { replace: true }));
    expect(sides.result.current).toEqual({ side: false, panel: false });
    act(() => usePlaceStore.getState().setPhase("landing"));
    expect(sides.result.current).toEqual({ side: true, panel: true });
  });
});
