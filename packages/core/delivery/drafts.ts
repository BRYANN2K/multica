// Words typed to pass a task on or to ask a question back, kept by task until
// sent: closing the dialog or a change arriving loses nothing.

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registerDraftCleanup } from "../drafts/cleanup-registry";
import { defaultStorage } from "../platform/storage";
import { createWorkspaceAwareStorage, registerForWorkspaceRehydration } from "../platform/workspace-storage";

export interface PassDraft {
  /** The studio chosen, by workflow. */
  workflowId?: string;
  laneKey?: string;
  /** One entry per line. Absent until the person edits what was prefilled. */
  decided?: string;
  notChecked?: string;
  fields?: Record<string, string>;
  question?: string;
  /** The earlier task the question goes to; the one it came from when empty. */
  askedId?: string;
}

interface PassDraftState {
  drafts: Record<string, PassDraft>;
  change: (issueId: string, patch: Partial<PassDraft>) => void;
  clear: (issueId: string, keys: readonly (keyof PassDraft)[]) => void;
}

export const usePassDraftStore = create<PassDraftState>()(
  persist(
    (set) => ({
      drafts: {},
      change: (issueId, patch) => set((s) => ({ drafts: { ...s.drafts, [issueId]: { ...s.drafts[issueId], ...patch } } })),
      clear: (issueId, keys) =>
        set((s) => {
          const draft = { ...s.drafts[issueId] };
          for (const key of keys) delete draft[key];
          const drafts = { ...s.drafts };
          if (Object.keys(draft).length) drafts[issueId] = draft;
          else delete drafts[issueId];
          return { drafts };
        }),
    }),
    {
      name: "multica_pass_drafts",
      storage: createJSONStorage(() => createWorkspaceAwareStorage(defaultStorage)),
      partialize: (s) => ({ drafts: s.drafts }),
      // A workspace with nothing stored has no drafts, not the previous one's.
      merge: (persisted, current) => ({
        ...current,
        drafts: (persisted as { drafts?: Record<string, PassDraft> } | undefined)?.drafts ?? {},
      }),
    },
  ),
);

registerForWorkspaceRehydration(() => usePassDraftStore.persist.rehydrate());

registerDraftCleanup({
  storageKey: "multica_pass_drafts",
  workspaceScoped: true,
  resetInMemory: () => usePassDraftStore.setState({ drafts: {} }),
});
