import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useWindowStore } from "@multica/core/window";
import { useTabStore } from "@/stores/tab-store";
import { pageAsked, useHomeFrame } from "./start";

// The app registers the chat store when it starts.
vi.mock("@multica/core/chat", () => ({ useChatStore: { getState: () => ({}) } }));

const front = () => {
  const group = useTabStore.getState().byWorkspace.acme!;
  return group.tabs.find((tab) => tab.id === group.activeTabId)!.url;
};
const openWindow = () => {
  renderHook(() => useHomeFrame("acme", true));
  const url = front();
  cleanup();
  return url;
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  useWindowStore.setState({ enabled: true, start: "home" });
  useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {} });
  useTabStore.getState().switchWorkspace("acme", "/acme/issues");
});

describe("what the app opens on", () => {
  it("opens on the home at a cold start, not when the window is only reloaded", () => {
    expect(openWindow()).toBe("/acme/chat?home=1");
    useTabStore.getState().openTab("/acme/inbox", "", { activate: true });
    expect(openWindow()).toBe("/acme/inbox");
  });

  it("opens on the last page when the setting says so", () => {
    useWindowStore.setState({ start: "last" });
    expect(openWindow()).toBe("/acme/issues");
  });

  it("leaves a window opened for a workspace where it is", () => {
    window.desktopAPI = { windowContext: { kind: "main", workspaceSlug: "acme" } } as typeof window.desktopAPI;
    expect(openWindow()).toBe("/acme/issues");
    window.desktopAPI = undefined as unknown as typeof window.desktopAPI;
  });

  // Last: what was asked for is remembered for as long as the app runs.
  it("gives way to a page that was asked for", () => {
    pageAsked();
    expect(openWindow()).toBe("/acme/issues");
  });
});
