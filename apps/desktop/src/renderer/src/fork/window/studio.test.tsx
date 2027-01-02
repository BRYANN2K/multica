import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { setHomeLeads } from "@/stores/home-url";
import { useTabStore } from "@/stores/tab-store";
import { goHome } from "./home";
import { useViewProject } from "./frame";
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

const who = vi.hoisted(() => ({ guest: false }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => who.guest }));
vi.mock("@multica/core/paths", async (original) => ({ ...(await original<object>()), useCurrentWorkspace: () => ({ id: "ws" }) }));

const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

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

  it("keeps the project in view through the measures and a workflow's editor", () => {
    renderHook(() => useViewProject(), { wrapper });
    const go = (url: string) => act(() => useTabStore.getState().navigateActiveSession(url));
    go("/acme/factory?project=shop");
    expect(group().projectId).toBe("shop");
    for (const url of ["/acme/issues?measures=1", "/acme/factory?factory=w1&edit=1", "/acme/settings?tab=advanced"]) {
      go(url);
      expect(group().projectId, url).toBe("shop");
    }
    go("/acme/issues?measures=1&project=ops");
    expect(group().projectId).toBe("ops");
    // All the tasks is a choice of its own.
    go("/acme/issues");
    expect(group().projectId).toBeNull();
  });

  it("knows the pages of the space, and not a tool in front of one", () => {
    const { result } = renderHook(() => useSpaceUrl());
    expect(result.current).toBeNull();
    act(() => useTabStore.getState().navigateActiveSession("/acme/agents"));
    expect(result.current).toBe("/acme/agents");
    act(() => void useTabStore.getState().openTab("/acme/terminal/t1", "", { activate: true }));
    expect(result.current).toBeNull();
  });

  it("gives the automations no list, which the dock leads to, but for a guest", () => {
    act(() => useTabStore.getState().navigateActiveSession("/acme/autopilots?automation=a1"));
    expect(renderHook(() => useSpaceUrl()).result.current).toBeNull();
    who.guest = true;
    expect(renderHook(() => useSpaceUrl()).result.current).not.toBeNull();
    who.guest = false;
    // All the settings of one are a page of the space.
    act(() => useTabStore.getState().navigateActiveSession("/acme/autopilots/a1"));
    expect(renderHook(() => useSpaceUrl()).result.current).toBe("/acme/autopilots/a1");
  });
});
