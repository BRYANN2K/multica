// What is open and chosen on the Issues page, so that leaving it loses nothing.

import { create } from "zustand";

interface TrackerState {
  /** Row being read, by workspace. */
  current: Record<string, string | null>;
  /** Rows to make tasks of, by workspace. */
  checked: Record<string, readonly string[]>;
  read: (workspaceId: string, key: string | null) => void;
  check: (workspaceId: string, keys: readonly string[]) => void;
}

export const useTrackerStore = create<TrackerState>()((set) => ({
  current: {},
  checked: {},
  read: (workspaceId, key) => set((state) => ({ current: { ...state.current, [workspaceId]: key } })),
  check: (workspaceId, keys) => set((state) => ({ checked: { ...state.checked, [workspaceId]: keys } })),
}));
