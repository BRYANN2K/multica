"use client";

import { create } from "zustand";

/**
 * How far the first message has taken the window: `first` while nothing is
 * sent, `leaving` while the place is crossed, `landing` while the discussion
 * comes in, `off` the rest of the time.
 */
export type PlacePhase = "off" | "first" | "leaving" | "landing";

interface PlaceState {
  /** Behind the whole window, where the place is drawn. Null outside the full window. */
  host: HTMLElement | null;
  setHost: (host: HTMLElement | null) => void;
  /** Said by the chat in front, read by the frame around it. */
  phase: PlacePhase;
  setPhase: (phase: PlacePhase) => void;
}

export const usePlaceStore = create<PlaceState>()((set) => ({
  host: null,
  setHost: (host) => set({ host }),
  phase: "off",
  setPhase: (phase) => set({ phase }),
}));
