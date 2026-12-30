"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** What a person chooses about what a chat holds, on this computer. */
export interface DiscussionSettings {
  /** Merging takes a press held to the end. Off, one press is enough. */
  holdToMerge: boolean;
  /** Lines of a failed check shown in the chat. */
  logLines: number;
  /** Say what changed since the last visit. */
  showChanges: boolean;
}

export const DEFAULT_DISCUSSION_SETTINGS: DiscussionSettings = { holdToMerge: true, logLines: 14, showChanges: true };

interface DiscussionState {
  settings: DiscussionSettings;
  changeSettings: (patch: Partial<DiscussionSettings>) => void;
}

export const useDiscussionStore = create<DiscussionState>()(
  persist(
    (set) => ({
      settings: DEFAULT_DISCUSSION_SETTINGS,
      changeSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
    }),
    {
      name: "multica_discussion",
      storage: createJSONStorage(() => defaultStorage),
      // A setting added later takes its usual value.
      merge: (saved, now) => {
        const kept = (saved ?? {}) as Partial<DiscussionState>;
        return { ...now, ...kept, settings: { ...now.settings, ...kept.settings } };
      },
    },
  ),
);
