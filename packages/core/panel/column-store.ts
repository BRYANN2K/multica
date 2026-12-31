"use client";

import { useCallback } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

interface ColumnState {
  /** The column of a task page, open beside it. Kept per person. */
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The same column lying over a narrow page: closed until asked for, not kept. */
  overOpen: boolean;
  setOverOpen: (open: boolean) => void;
  /** Sections a person folded or unfolded, by key. Absent keeps the section's own default. */
  folded: Record<string, boolean>;
  setFolded: (key: string, folded: boolean) => void;
}

export const useColumnStore = create<ColumnState>()(
  persist(
    (set) => ({
      open: true,
      setOpen: (open) => set({ open }),
      overOpen: false,
      setOverOpen: (overOpen) => set({ overOpen }),
      folded: {},
      setFolded: (key, folded) => set((state) => (state.folded[key] === folded ? state : { folded: { ...state.folded, [key]: folded } })),
    }),
    {
      name: "multica_task_column",
      storage: createJSONStorage(() => defaultStorage),
      partialize: ({ open, folded }) => ({ open, folded }),
    },
  ),
);

/** Whether a section of the column is open, remembered from one task to the next. */
export function useColumnFold(key: string, defaultOpen = true): [boolean, (open: boolean) => void] {
  const folded = useColumnStore((state) => state.folded[key]);
  const setFolded = useColumnStore((state) => state.setFolded);
  const setOpen = useCallback((open: boolean) => setFolded(key, !open), [key, setFolded]);
  return [folded === undefined ? defaultOpen : !folded, setOpen];
}
