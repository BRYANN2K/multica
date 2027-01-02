"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** The home and the four ways to look at the work, in the order of the window's switch. */
export const WINDOW_MODES = ["home", "pilot", "tasks", "talk", "review"] as const;
export type WindowMode = (typeof WINDOW_MODES)[number];
/** The three top-bar modes: Home, Inbox (fused Pilot + Review) and Factory. Chat lives in the side list. */
export const VISIBLE_WINDOW_MODES = ["home", "pilot", "tasks"] as const satisfies readonly WindowMode[];

/** What lies behind the window's glass: a painted night, the desktop, or nothing. */
export const WINDOW_GROUNDS = ["night", "desktop", "plain"] as const;
export type WindowGround = (typeof WINDOW_GROUNDS)[number];

/** The full window's two frames: the one with the side list, and Studio. */
export const WINDOW_FRAMES = ["standard", "studio"] as const;
export type WindowFrame = (typeof WINDOW_FRAMES)[number];

/** What the app opens on at a cold start. */
export const WINDOW_STARTS = ["home", "last"] as const;
export type WindowStart = (typeof WINDOW_STARTS)[number];

/** A ground the glass shows something of. */
export type GlassGround = Exclude<WindowGround, "plain">;

/** How much of the ground shows through the frame, in percent. */
export const WINDOW_GLASS = { min: 10, max: 70, step: 2 } as const;

interface WindowState {
  /** The full-window layout. Off, the former shell comes back as it was. */
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  frame: WindowFrame;
  setFrame: (frame: WindowFrame) => void;
  start: WindowStart;
  setStart: (start: WindowStart) => void;
  ground: WindowGround;
  setGround: (ground: WindowGround) => void;
  /** Each ground keeps its own amount: a desktop needs more than the night. */
  glass: Record<GlassGround, number>;
  setGlass: (ground: GlassGround, glass: number) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  panelWidth: number;
  setPanelWidth: (width: number) => void;
  /** The last number counted beside a mode, by workspace: shown at the next
   *  start until it is counted again. */
  counted: Record<string, Partial<Record<WindowMode, number>>>;
  keepCount: (wsId: string, mode: WindowMode, count: number) => void;
}

export const useWindowStore = create<WindowState>()(
  persist(
    (set) => ({
      enabled: true,
      setEnabled: (enabled) => set({ enabled }),
      frame: "standard",
      setFrame: (frame) => set({ frame }),
      start: "home",
      setStart: (start) => set({ start }),
      ground: "desktop",
      setGround: (ground) => set({ ground }),
      glass: { night: 34, desktop: 60 },
      setGlass: (ground, glass) => set((state) => ({ glass: { ...state.glass, [ground]: glass } })),
      panelOpen: false,
      setPanelOpen: (panelOpen) => set({ panelOpen }),
      panelWidth: 384,
      setPanelWidth: (panelWidth) => set({ panelWidth }),
      counted: {},
      keepCount: (wsId, mode, count) =>
        set((state) =>
          state.counted[wsId]?.[mode] === count
            ? state
            : { counted: { ...state.counted, [wsId]: { ...state.counted[wsId], [mode]: count } } },
        ),
    }),
    {
      name: "multica_window",
      storage: createJSONStorage(() => defaultStorage),
      // The panel used to be open by default, and that default was saved with
      // the rest: it starts closed once, then keeps the person's choice.
      version: 1,
      migrate: (saved, version) => ({ ...(saved as WindowState), ...(version < 1 && { panelOpen: false }) }),
    },
  ),
);
