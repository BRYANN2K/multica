import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registerDraftCleanup } from "../drafts/cleanup-registry";
import { defaultStorage } from "../platform/storage";
import { createWorkspaceAwareStorage, registerForWorkspaceRehydration } from "../platform/workspace-storage";
import type { IssueStatus } from "../types";

/** The reason typed for one task, and what was posted from it so it is posted once. */
export interface SendBackDraft {
  reason: string;
  posted?: { content: string; key: string };
}

interface SendBackState {
  /** The task and the earlier step it is about to go back to. */
  target: { issueId: string; status: IssueStatus } | null;
  /** Kept by task until sent, however the question is closed. */
  drafts: Record<string, SendBackDraft>;
  ask: (issueId: string, status: IssueStatus) => void;
  close: () => void;
  setDraft: (issueId: string, draft: SendBackDraft | null) => void;
}

export const useSendBackStore = create<SendBackState>()(
  persist(
    (set) => ({
      target: null,
      drafts: {},
      ask: (issueId, status) => set({ target: { issueId, status } }),
      close: () => set({ target: null }),
      setDraft: (issueId, draft) =>
        set((s) => {
          const drafts = { ...s.drafts };
          if (draft && (draft.reason || draft.posted)) drafts[issueId] = draft;
          else delete drafts[issueId];
          return { drafts };
        }),
    }),
    {
      name: "multica_send_back_drafts",
      storage: createJSONStorage(() => createWorkspaceAwareStorage(defaultStorage)),
      partialize: (s) => ({ drafts: s.drafts }),
      // A workspace with nothing stored has no drafts, not the previous one's.
      merge: (persisted, current) => ({
        ...current,
        drafts: (persisted as { drafts?: Record<string, SendBackDraft> } | undefined)?.drafts ?? {},
      }),
    },
  ),
);

registerForWorkspaceRehydration(() => useSendBackStore.persist.rehydrate());

registerDraftCleanup({
  storageKey: "multica_send_back_drafts",
  workspaceScoped: true,
  resetInMemory: () => useSendBackStore.setState({ drafts: {} }),
});
