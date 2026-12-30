"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** The four ways to look at the work, in the order of the window's switch. */
export const WINDOW_MODES = ["pilot", "tasks", "talk", "review"] as const;
export type WindowMode = (typeof WINDOW_MODES)[number];

interface WindowState {
  /** The full-window layout. Off, the former shell comes back as it was. */
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  panelWidth: number;
  setPanelWidth: (width: number) => void;
}

export const useWindowStore = create<WindowState>()(
  persist(
    (set) => ({
      enabled: true,
      setEnabled: (enabled) => set({ enabled }),
      panelOpen: true,
      setPanelOpen: (panelOpen) => set({ panelOpen }),
      panelWidth: 384,
      setPanelWidth: (panelWidth) => set({ panelWidth }),
    }),
    { name: "multica_window", storage: createJSONStorage(() => defaultStorage) },
  ),
);
