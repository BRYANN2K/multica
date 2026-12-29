"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** What a person chooses about a run read as a conversation, on this computer. */
export interface RunViewSettings {
  /** How many of the agent's last messages stay open. The older ones fold. */
  openMessages: number;
  /** From how many seconds a `sleep` is a wait. */
  waitSeconds: number;
  /** Commands that only wait. A command is one when it holds all the words, in order. */
  waitCommands: readonly string[];
}

export const DEFAULT_RUN_VIEW_SETTINGS: RunViewSettings = {
  openMessages: 7,
  waitSeconds: 30,
  waitCommands: ["gh run watch", "gh pr checks --watch"],
};

interface RunViewState {
  settings: RunViewSettings;
  changeSettings: (patch: Partial<RunViewSettings>) => void;
}

export const useRunViewStore = create<RunViewState>()(
  persist(
    (set) => ({
      settings: DEFAULT_RUN_VIEW_SETTINGS,
      changeSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
    }),
    {
      name: "multica_run_view",
      storage: createJSONStorage(() => defaultStorage),
      // A setting added later takes its usual value.
      merge: (saved, now) => {
        const kept = (saved ?? {}) as Partial<RunViewState>;
        return { ...now, ...kept, settings: { ...now.settings, ...kept.settings } };
      },
    },
  ),
);
