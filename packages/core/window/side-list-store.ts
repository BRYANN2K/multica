"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

interface SideListState {
  /** Projects folded away in the window's side list, on this computer. */
  folded: Record<string, true>;
  setFolded: (projectId: string, folded: boolean) => void;
}

export const useSideListStore = create<SideListState>()(
  persist(
    (set) => ({
      folded: {},
      setFolded: (projectId, folded) =>
        set((state) => {
          const { [projectId]: _was, ...rest } = state.folded;
          return { folded: folded ? { ...rest, [projectId]: true } : rest };
        }),
    }),
    { name: "multica_window_side", storage: createJSONStorage(() => defaultStorage) },
  ),
);
