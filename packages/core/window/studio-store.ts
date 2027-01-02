"use client";

// How a person left the Studio frame: how each studio is split between the chat
// and the view, and for which tasks they opened the chat beside a web page. The
// task in hand is not here: the address says it.

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** Chat and view side by side, the chat alone, or the view alone. */
export type StudioSide = "split" | "chat" | "view";

export interface StudioLayout {
  side?: StudioSide;
  /** The chat's width in pixels; absent, the usual one. */
  width?: number;
}

interface StudioState {
  /** By studio, which is a workflow id. */
  layouts: Record<string, StudioLayout>;
  /** Tasks whose web page is read with the chat open beside it. */
  browserChat: Record<string, boolean>;
  setSide: (studio: string, side: StudioSide) => void;
  setWidth: (studio: string, width: number | undefined) => void;
  setBrowserChat: (taskId: string, open: boolean) => void;
}

/** A person's choices for a task are forgotten past this many. */
const KEPT = 200;

function bounded<T>(record: Record<string, T>, key: string, value: T): Record<string, T> {
  const { [key]: _old, ...rest } = record;
  const entries = [...Object.entries(rest), [key, value] as const];
  return Object.fromEntries(entries.slice(-KEPT));
}

export const useStudioStore = create<StudioState>()(
  persist(
    (set) => ({
      layouts: {},
      browserChat: {},
      setSide: (studio, side) =>
        set((s) => ({ layouts: { ...s.layouts, [studio]: { ...s.layouts[studio], side } } })),
      setWidth: (studio, width) =>
        set((s) => ({ layouts: { ...s.layouts, [studio]: { ...s.layouts[studio], width } } })),
      setBrowserChat: (taskId, open) => set((s) => ({ browserChat: bounded(s.browserChat, taskId, open) })),
    }),
    { name: "multica_studio", storage: createJSONStorage(() => defaultStorage) },
  ),
);
