/** What a person is writing in a section, kept until saved, and when they last read each dossier. */

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registerDraftCleanup } from "../drafts/cleanup-registry";
import { createWorkspaceAwareStorage, registerForWorkspaceRehydration } from "../platform/workspace-storage";
import { defaultStorage } from "../platform/storage";

export interface SectionDraft {
  text: string;
  /** The section as it was when the writing began, and its version. */
  base: string;
  version: string;
}

interface SectionState {
  /** By task, then section. */
  drafts: Record<string, Record<string, SectionDraft>>;
  /** By task: when its dossier was last left. */
  seen: Record<string, string>;
  setDraft: (issueId: string, key: string, draft: SectionDraft | null) => void;
  leave: (issueId: string, at: string) => void;
}

const STORAGE_KEY = "multica_dossier_sections";
/** Reading many dossiers must not grow the store for ever. */
const SEEN_KEPT = 200;

export const useDossierSectionStore = create<SectionState>()(
  persist(
    (set) => ({
      drafts: {},
      seen: {},
      setDraft: (issueId, key, draft) =>
        set((s) => {
          const { [key]: _old, ...rest } = s.drafts[issueId] ?? {};
          const mine = draft ? { ...rest, [key]: draft } : rest;
          const { [issueId]: _all, ...others } = s.drafts;
          return { drafts: Object.keys(mine).length > 0 ? { ...others, [issueId]: mine } : others };
        }),
      leave: (issueId, at) =>
        set((s) => {
          const { [issueId]: _old, ...others } = s.seen;
          return { seen: Object.fromEntries([...Object.entries(others).slice(1 - SEEN_KEPT), [issueId, at]]) };
        }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => createWorkspaceAwareStorage(defaultStorage)),
      partialize: (s) => ({ drafts: s.drafts, seen: s.seen }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<Pick<SectionState, "drafts" | "seen">>;
        return { ...current, drafts: stored.drafts ?? {}, seen: stored.seen ?? {} };
      },
    },
  ),
);

registerForWorkspaceRehydration(() => useDossierSectionStore.persist.rehydrate());

registerDraftCleanup({
  storageKey: STORAGE_KEY,
  workspaceScoped: true,
  resetInMemory: () => useDossierSectionStore.setState({ drafts: {}, seen: {} }),
});
