// Which folders are open in the tree, per project folder. In memory: a fresh
// start shows a tidy tree.

import { create } from "zustand";

interface FilesState {
  open: Record<string, ReadonlySet<string>>;
  toggle: (root: string, dir: string) => void;
  /** Open every folder above a file. */
  reveal: (root: string, path: string) => void;
  collapse: (root: string) => void;
}

const NONE: ReadonlySet<string> = new Set();

export const openDirsOf = (root: string) => (state: FilesState) => state.open[root] ?? NONE;

export const useFilesStore = create<FilesState>((set) => ({
  open: {},
  toggle: (root, dir) =>
    set((state) => {
      const next = new Set(state.open[root]);
      if (!next.delete(dir)) next.add(dir);
      return { open: { ...state.open, [root]: next } };
    }),
  reveal: (root, path) =>
    set((state) => {
      const parts = path.split("/").slice(0, -1);
      const dirs = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
      const current = state.open[root] ?? NONE;
      return dirs.every((dir) => current.has(dir))
        ? state
        : { open: { ...state.open, [root]: new Set([...current, ...dirs]) } };
    }),
  collapse: (root) => set((state) => ({ open: { ...state.open, [root]: NONE } })),
}));
