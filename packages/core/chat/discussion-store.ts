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

/** What a chat looked like when it was last on screen. */
export interface ChatVisit {
  at: string;
  /** Pull request key to its state. */
  pulls: Record<string, string>;
  /** Task id or identifier to its status. */
  tasks: Record<string, string>;
}

const KEPT_VISITS = 100;

interface DiscussionState {
  settings: DiscussionSettings;
  changeSettings: (patch: Partial<DiscussionSettings>) => void;
  visits: Record<string, ChatVisit>;
  see: (sessionId: string, visit: ChatVisit) => void;
}

export const useDiscussionStore = create<DiscussionState>()(
  persist(
    (set) => ({
      settings: DEFAULT_DISCUSSION_SETTINGS,
      changeSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      visits: {},
      see: (sessionId, visit) =>
        set(({ visits }) => {
          const { [sessionId]: before, ...others } = visits;
          // What is not read yet keeps the value it had.
          const next: ChatVisit = {
            at: visit.at,
            pulls: { ...before?.pulls, ...visit.pulls },
            tasks: { ...before?.tasks, ...visit.tasks },
          };
          // Insertion order is visit order, so the oldest chats drop first.
          return { visits: Object.fromEntries([...Object.entries(others).slice(1 - KEPT_VISITS), [sessionId, next]]) };
        }),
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
