// What agents do to the pages of the browser: who uses them, where the pointer
// is and how large they are. It outlives the views, so a page an agent opens in
// the background is known before it is drawn.

import { create } from "zustand";
import type { ForkBrowserPointer, ForkBrowserSize, ForkDriver } from "@shared/fork-workbench";
import type { AgentConversation } from "../shared/agent-control";

export interface PageUse {
  driver: ForkDriver | null;
  pointer: ForkBrowserPointer | null;
  size: ForkBrowserSize;
  zoom: number;
  chat: AgentConversation | null;
}

const UNUSED: PageUse = { driver: null, pointer: null, size: null, zoom: 1, chat: null };

interface AgentPagesState {
  pages: Record<string, PageUse>;
  update: (tabId: string, patch: Partial<PageUse>) => void;
  remove: (tabId: string) => void;
}

export const useAgentPages = create<AgentPagesState>()((set) => ({
  pages: {},
  update: (tabId, patch) =>
    set(({ pages }) => ({ pages: { ...pages, [tabId]: { ...UNUSED, ...pages[tabId], ...patch } } })),
  remove: (tabId) =>
    set(({ pages }) => {
      const { [tabId]: _gone, ...rest } = pages;
      return { pages: rest };
    }),
}));

export const usePageUse = (tabId: string): PageUse => useAgentPages((state) => state.pages[tabId] ?? UNUSED);

/** Follow the agents. Returns what stops it. */
export function followAgentPages(): () => void {
  const api = window.desktopAPI.forkWorkbench;
  const { update } = useAgentPages.getState();
  const stop = [
    api.onBrowserDriver(({ tabId, driver }) => update(tabId, { driver, ...(driver ? {} : { pointer: null }) })),
    api.onBrowserPointer(({ tabId, ...pointer }) => update(tabId, { pointer })),
    api.onBrowserViewport(({ tabId, size }) => update(tabId, { size, zoom: 1 })),
  ];
  return () => stop.forEach((off) => off());
}
