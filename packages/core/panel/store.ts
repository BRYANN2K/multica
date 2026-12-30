"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";
import type { PanelPlace, PanelPlaceKind } from "./types";

/** A request for a view that an agent has not answered yet. */
export interface PanelAsk {
  agentId: string;
  sessionId: string;
  taskId: string;
  text: string;
  place: PanelPlace;
  /** Revision of each view when it was asked, to tell which one answered. */
  before: Record<string, number>;
}

interface PanelState {
  /** "place", "overview" or the id of a view. */
  tab: string;
  setTab: (tab: string) => void;
  /** The person's own suggestions, by place. A place left alone has the usual ones. */
  suggestions: Partial<Record<PanelPlaceKind, string[]>>;
  setSuggestions: (kind: PanelPlaceKind, list: string[] | null) => void;
  /** Revision of each view the person has already seen. */
  seen: Record<string, number>;
  see: (viewId: string, revision: number) => void;
  ask: PanelAsk | null;
  setAsk: (ask: PanelAsk | null) => void;
}

export const usePanelStore = create<PanelState>()(
  persist(
    (set) => ({
      tab: "place",
      setTab: (tab) => set({ tab }),
      suggestions: {},
      setSuggestions: (kind, list) =>
        set((state) => {
          const { [kind]: _old, ...others } = state.suggestions;
          return { suggestions: list ? { ...others, [kind]: list } : others };
        }),
      seen: {},
      see: (viewId, revision) =>
        set((state) => ((state.seen[viewId] ?? 0) >= revision ? state : { seen: { ...state.seen, [viewId]: revision } })),
      ask: null,
      setAsk: (ask) => set({ ask }),
    }),
    {
      name: "multica_panel",
      storage: createJSONStorage(() => defaultStorage),
      partialize: ({ suggestions, seen }) => ({ suggestions, seen }),
    },
  ),
);
