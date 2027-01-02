// What is open and chosen on the Issues page, so that leaving it loses nothing.

import { create } from "zustand";
import { persist } from "zustand/middleware";

interface TrackerState {
  /** Row being read, by workspace. */
  current: Record<string, string | null>;
  /** Rows to make tasks of, by workspace. */
  checked: Record<string, readonly string[]>;
  /** Also take the issues in their tracker: the last choice, kept on this computer. */
  take: boolean;
  read: (workspaceId: string, key: string | null) => void;
  check: (workspaceId: string, keys: readonly string[]) => void;
  setTake: (take: boolean) => void;
}

export const useTrackerStore = create<TrackerState>()(
  persist(
    (set) => ({
      current: {},
      checked: {},
      take: false,
      read: (workspaceId, key) => set((state) => ({ current: { ...state.current, [workspaceId]: key } })),
      check: (workspaceId, keys) => set((state) => ({ checked: { ...state.checked, [workspaceId]: keys } })),
      setTake: (take) => set({ take }),
    }),
    { name: "multica_fork_tracker", partialize: ({ take }) => ({ take }) },
  ),
);
