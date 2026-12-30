"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** The four ways to look at the work, in the order of the window's switch. */
export const WINDOW_MODES = ["pilot", "tasks", "talk", "review"] as const;
export type WindowMode = (typeof WINDOW_MODES)[number];

/** What lies behind the window's glass: a painted night, the desktop, or nothing. */
export const WINDOW_GROUNDS = ["night", "desktop", "plain"] as const;
export type WindowGround = (typeof WINDOW_GROUNDS)[number];

/** How much of the ground shows through the frame, in percent. */
export const WINDOW_GLASS = { min: 10, max: 70, step: 2, usual: 34 } as const;

interface WindowState {
  /** The full-window layout. Off, the former shell comes back as it was. */
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  ground: WindowGround;
  setGround: (ground: WindowGround) => void;
  glass: number;
  setGlass: (glass: number) => void;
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
      ground: "night",
      setGround: (ground) => set({ ground }),
      glass: WINDOW_GLASS.usual,
      setGlass: (glass) => set({ glass }),
      panelOpen: true,
      setPanelOpen: (panelOpen) => set({ panelOpen }),
      panelWidth: 384,
      setPanelWidth: (panelWidth) => set({ panelWidth }),
    }),
    { name: "multica_window", storage: createJSONStorage(() => defaultStorage) },
  ),
);
