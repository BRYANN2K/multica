import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registerDraftCleanup } from "../drafts/cleanup-registry";
import { createWorkspaceAwareStorage, registerForWorkspaceRehydration } from "../platform/workspace-storage";
import { defaultStorage } from "../platform/storage";

interface ReviewQueueState {
  /** The entry a verdict was just given on: the next one is offered. */
  given: { issueId: string; pullKey: string } | null;
  give: (given: { issueId: string; pullKey: string }) => void;
  clearGiven: () => void;
  /** Text being written, by what it is for. Kept until the server has it. */
  drafts: Record<string, string>;
  setDraft: (issueId: string, text: string) => void;
}

export const useReviewQueueStore = create<ReviewQueueState>()(
  persist(
    (set) => ({
      given: null,
      give: (given) => set({ given }),
      clearGiven: () => set({ given: null }),
      drafts: {},
      setDraft: (issueId, text) =>
        set((state) => {
          const drafts = { ...state.drafts };
          if (text) drafts[issueId] = text;
          else delete drafts[issueId];
          return { drafts };
        }),
    }),
    {
      name: "multica_review_queue",
      storage: createJSONStorage(() => createWorkspaceAwareStorage(defaultStorage)),
      partialize: ({ drafts }) => ({ drafts }),
      // An empty namespace means no drafts, not those of the workspace before.
      merge: (persisted, current) => ({
        ...current,
        given: null,
        drafts: (persisted as { drafts?: Record<string, string> } | undefined)?.drafts ?? {},
      }),
    },
  ),
);

registerForWorkspaceRehydration(() => useReviewQueueStore.persist.rehydrate());

registerDraftCleanup({
  storageKey: "multica_review_queue",
  workspaceScoped: true,
  resetInMemory: () => useReviewQueueStore.setState({ given: null, drafts: {} }),
});
