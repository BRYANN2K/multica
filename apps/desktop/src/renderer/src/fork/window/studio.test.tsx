import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { setHomeLeads } from "@/stores/home-url";
import { useTabStore } from "@/stores/tab-store";
import { goHome } from "./home";
import { useHomeProject, useSpaceUrl } from "./studio";

const chat = vi.hoisted(() => ({ picked: null as string | null, listeners: new Set<() => void>() }));
vi.mock("@multica/core/chat", async () => {
  const { useSyncExternalStore } = await import("react");
  const state = {
    setSelectedProjectId: (id: string | null) => {
      chat.picked = id;
      for (const listener of chat.listeners) listener();
    },
  };
  const subscribe = (listener: () => void) => {
    chat.listeners.add(listener);
    return () => chat.listeners.delete(listener);
  };
  const useChatStore = Object.assign(
    (select: (s: { selectedProjectId: string | null }) => unknown) =>
      useSyncExternalStore(subscribe, () => select({ selectedProjectId: chat.picked })),
    { getState: () => state },
  );
  return { useChatStore };
});

const group = () => useTabStore.getState().byWorkspace.acme!;
const pick = (projectId: string | null) =>
  act(() => (chat.picked = projectId, chat.listeners.forEach((listener) => listener())));

beforeEach(() => {
  localStorage.clear();
  chat.picked = "other";
  setHomeLeads(true);
  useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {}, closedTabs: {} });
  useTabStore.getState().switchWorkspace("acme", "/acme/issues");
});

afterEach(() => {
  cleanup();
  setHomeLeads(false);
});

describe("studio home project", () => {
  it("takes the project in view on arrival, then moves the dock with what is chosen", () => {
    act(() => useTabStore.getState().setViewProject("shop"));
    renderHook(() => useHomeProject());
    act(() => goHome());
    expect(chat.picked).toBe("shop");
    expect(group().projectId).toBe("shop");
    pick("ops");
    expect(group().projectId).toBe("ops");
    pick(null);
    expect(group().projectId).toBeNull();
  });

  it("gives the dock the home's project when none is in view, and leaves other pages alone", () => {
    // A start on the home: no project in view yet, the home remembers its last one.
    act(() => goHome());
    chat.picked = "shop";
    renderHook(() => useHomeProject());
    expect(group().projectId).toBe("shop");
    act(() => useTabStore.getState().navigateActiveSession("/acme/issues"));
    pick("ops");
    expect(group().projectId).toBe("shop");
  });

  it("knows the pages of the space, and not a tool in front of one", () => {
    const { result } = renderHook(() => useSpaceUrl());
    expect(result.current).toBeNull();
    act(() => useTabStore.getState().navigateActiveSession("/acme/agents"));
    expect(result.current).toBe("/acme/agents");
    act(() => void useTabStore.getState().openTab("/acme/terminal/t1", "", { activate: true }));
    expect(result.current).toBeNull();
  });
});
