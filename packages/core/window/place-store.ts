"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/**
 * How far the first message has taken the window: `first` while nothing is
 * sent, `leaving` while the place is crossed, `landing` while the discussion
 * comes in, `off` the rest of the time.
 */
export type PlacePhase = "off" | "first" | "leaving" | "landing";

/** How the floor of the place is laid out: one for the home, one per mode. */
export type PlaceOrder = "home" | "chat" | "tasks" | "review" | "pilot";

/** Something real happened: one wave runs down the floor. */
export interface PlaceBeat {
  /** Which column of the floor. A string (a task, a run) always picks the same one. */
  lane?: number | string;
  /** Degrees of the oklch wheel. Absent: from the lane. */
  hue?: number;
  /** `fail` turns the place red for a moment. */
  kind: "step" | "fail";
}

/** Where the first answer appears, in viewport pixels. */
export interface PlaceSpot {
  x: number;
  y: number;
  r: number;
}

/** An agent's light, resolved (`lightOf`): what shapes its body, and its color. */
export interface PlaceLight {
  letters: string;
  seed: number;
  /** Null: the letters pick how the threads are laid. */
  weave: number | null;
  /** Degrees of the oklch wheel. */
  hue: number;
}

/** What the first-message screen tells the place about itself. */
export interface PlaceHome {
  /** The light in the middle. */
  light: PlaceLight;
  /** 0 to 1, null when the model has no levels. */
  effort: number | null;
  picking: boolean;
  awake: boolean;
  /** Goes up by one per key typed. */
  beat: number;
  /** Top of the message box, in pixels from the top of the place. */
  boxTop: number;
  leaving: boolean;
  /** The room the column leaves free, in pixels from the left edge of the place. */
  room?: { left: number; right: number };
  land?: () => PlaceSpot | null;
  /** The last dive was too slow here: leaving only fades. */
  quick?: boolean;
}

interface PlaceState {
  /** Behind the whole window, where the place is drawn. Null outside the full window. */
  host: HTMLElement | null;
  setHost: (host: HTMLElement | null) => void;
  /** Said by the chat in front, read by the frame around it. */
  phase: PlacePhase;
  setPhase: (phase: PlacePhase) => void;
  /** The order of the mode in front. */
  order: PlaceOrder;
  setOrder: (order: PlaceOrder) => void;
  /** The first-message screen in front, if there is one. */
  home: PlaceHome | null;
  setHome: (home: PlaceHome | null) => void;
  /** True while the place is drawn and moving: only then is there a crossing to wait for. */
  live: boolean;
  setLive: (live: boolean) => void;
  /** When the message in the air was sent (`performance.now()`), 0 outside one. */
  divedAt: number;
  /** The last send held the page too long for a smooth crossing. */
  slow: boolean;
  /** A dive's frames came too far apart: this machine only fades from then on. */
  lagged: boolean;
}

export const usePlaceStore = create<PlaceState>()((set) => ({
  host: null,
  setHost: (host) => set({ host }),
  phase: "off",
  setPhase: (phase) => set({ phase }),
  order: "home",
  setOrder: (order) => set({ order }),
  home: null,
  setHome: (home) => set({ home }),
  live: false,
  setLive: (live) => set({ live }),
  divedAt: 0,
  slow: false,
  lagged: false,
}));

export const setPlaceOrder = (order: PlaceOrder): void => usePlaceStore.getState().setOrder(order);

const listeners = new Set<(beat: PlaceBeat) => void>();

/** Sends one wave through the place, if it is drawn. Nothing is kept. */
export function beatPlace(beat: PlaceBeat): void {
  for (const listener of listeners) listener(beat);
}

export function onPlaceBeat(listener: (beat: PlaceBeat) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const dives = new Set<(go: boolean) => void>();

/**
 * The first message is being sent: the place moves at once, before the screen
 * has had time to change.
 */
export function divePlace(): void {
  usePlaceStore.setState({ divedAt: performance.now() });
  if (placeCrosses()) for (const listener of dives) listener(true);
}

/** Whether leaving crosses the place, or only fades because it did not get through here. */
export function placeCrosses(): boolean {
  const { slow, lagged } = usePlaceStore.getState();
  return !slow && !lagged;
}

/** The page is too slow for the crossing under way: it is given up. */
export function skipPlaceDive(): void {
  for (const listener of dives) listener(false);
}

export function onPlaceDive(listener: (go: boolean) => void): () => void {
  dives.add(listener);
  return () => void dives.delete(listener);
}

/** In percent. 50 is the speed the place was drawn for. */
export const PLACE_STRENGTH = { min: 10, max: 100, step: 5, initial: 60 } as const;
export const PLACE_SPEED = { min: 10, max: 100, step: 5, initial: 50 } as const;

interface PlaceSettingsState {
  strength: number;
  setStrength: (strength: number) => void;
  speed: number;
  setSpeed: (speed: number) => void;
}

/** How the background shows, on this device. Whether it shows is `useChatLookStore.firstScene`. */
export const usePlaceSettings = create<PlaceSettingsState>()(
  persist(
    (set) => ({
      strength: PLACE_STRENGTH.initial,
      setStrength: (strength) => set({ strength }),
      speed: PLACE_SPEED.initial,
      setSpeed: (speed) => set({ speed }),
    }),
    { name: "multica_place", storage: createJSONStorage(() => defaultStorage) },
  ),
);
