// How a review looks and how far it got. Notes, viewed files and layout
// survive a restart; what is being compared is chosen again each time.
//
// Everything is filed under the review it belongs to: the folder for the Diffs
// tab, or the pull request.

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ForkReviewScope } from "@shared/fork-workbench";
import type { ReviewNote } from "./review-model";

export type DiffLayoutMode = "split" | "unified";

interface ReviewState {
  layout: DiffLayoutMode;
  ignoreWhitespace: boolean;
  fileList: "tree" | "flat";
  listOpen: boolean;
  listWidth: number;
  /** Signature a file had when it was marked viewed, per review and path. */
  viewed: Record<string, Record<string, string>>;
  /** Commit a file was viewed at, per review and path. */
  viewedAt: Record<string, Record<string, string>>;
  /** Agent asked last, per workspace and kind of request. */
  asked: Record<string, string>;
  notes: Record<string, ReviewNote[]>;

  scopes: Record<string, ForkReviewScope>;
  /** File in view, per folder. */
  active: Record<string, string>;
  /** Files opened or folded by hand, per folder. */
  folds: Record<string, Record<string, boolean>>;
  /** A file to scroll to, asked for from elsewhere. `seq` repeats a request. */
  jump: { root: string; path: string; seq: number } | null;

  set: (patch: Partial<Pick<ReviewState, "layout" | "ignoreWhitespace" | "fileList" | "listOpen" | "listWidth">>) => void;
  setScope: (root: string, scope: ForkReviewScope) => void;
  setActive: (root: string, path: string) => void;
  setFolds: (root: string, folds: Record<string, boolean>) => void;
  setViewed: (root: string, path: string, signature: string | null, commit?: string) => void;
  setAsked: (key: string, agentId: string) => void;
  addNote: (root: string, note: ReviewNote) => void;
  editNote: (root: string, id: string, body: string) => void;
  removeNote: (root: string, id: string) => void;
  clearNotes: (root: string) => void;
  requestJump: (root: string, path: string) => void;
}

const EMPTY_NOTES: ReviewNote[] = [];
const EMPTY_MAP: Record<string, never> = {};

export const notesOf = (root: string) => (state: ReviewState) => state.notes[root] ?? EMPTY_NOTES;
export const viewedOf = (root: string) => (state: ReviewState): Record<string, string> => state.viewed[root] ?? EMPTY_MAP;
export const viewedAtOf = (root: string) => (state: ReviewState): Record<string, string> => state.viewedAt[root] ?? EMPTY_MAP;
export const foldsOf = (root: string) => (state: ReviewState): Record<string, boolean> => state.folds[root] ?? EMPTY_MAP;

export const useReviewStore = create<ReviewState>()(
  persist(
    (set) => {
      const updateNotes = (root: string, change: (notes: ReviewNote[]) => ReviewNote[]) =>
        set((state) => ({ notes: { ...state.notes, [root]: change(state.notes[root] ?? []) } }));
      return {
        layout: "split",
        ignoreWhitespace: false,
        fileList: "tree",
        listOpen: true,
        listWidth: 280,
        viewed: {},
        viewedAt: {},
        asked: {},
        notes: {},
        scopes: {},
        active: {},
        folds: {},
        jump: null,

        set: (patch) => set(patch),
        setScope: (root, scope) =>
          set((state) => ({
            scopes: { ...state.scopes, [root]: scope },
            active: { ...state.active, [root]: "" },
            folds: { ...state.folds, [root]: {} },
          })),
        setActive: (root, path) =>
          set((state) => (state.active[root] === path ? state : { active: { ...state.active, [root]: path } })),
        setFolds: (root, folds) =>
          set((state) => ({ folds: { ...state.folds, [root]: { ...state.folds[root], ...folds } } })),
        setViewed: (root, path, signature, commit) =>
          set((state) => {
            const viewed = { ...state.viewed[root] };
            const viewedAt = { ...state.viewedAt[root] };
            delete viewed[path];
            delete viewedAt[path];
            if (signature !== null) viewed[path] = signature;
            if (signature !== null && commit) viewedAt[path] = commit;
            return {
              viewed: { ...state.viewed, [root]: viewed },
              viewedAt: { ...state.viewedAt, [root]: viewedAt },
              // A file read once gets out of the way, and comes back when unmarked.
              folds: { ...state.folds, [root]: { ...state.folds[root], [path]: signature !== null } },
            };
          }),
        setAsked: (key, agentId) => set((state) => ({ asked: { ...state.asked, [key]: agentId } })),
        addNote: (root, note) => updateNotes(root, (notes) => [...notes, note]),
        editNote: (root, id, body) =>
          updateNotes(root, (notes) => notes.map((note) => (note.id === id ? { ...note, body } : note))),
        removeNote: (root, id) => updateNotes(root, (notes) => notes.filter((note) => note.id !== id)),
        clearNotes: (root) => updateNotes(root, () => []),
        requestJump: (root, path) =>
          set((state) => ({ jump: { root, path, seq: (state.jump?.seq ?? 0) + 1 } })),
      };
    },
    {
      name: "multica_fork_review",
      partialize: ({ layout, ignoreWhitespace, fileList, listOpen, listWidth, viewed, viewedAt, asked, notes }) => ({
        layout,
        ignoreWhitespace,
        fileList,
        listOpen,
        listWidth,
        viewed,
        viewedAt,
        asked,
        notes,
      }),
    },
  ),
);
