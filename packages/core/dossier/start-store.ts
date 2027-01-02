/** What a person is starting in each studio, kept until the task exists: closing, leaving or a failure loses nothing. */

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { normalizeStoredUploads, type DraftUpload } from "../drafts";
import { registerDraftCleanup } from "../drafts/cleanup-registry";
import { createWorkspaceAwareStorage, registerForWorkspaceRehydration } from "../platform/workspace-storage";
import { defaultStorage } from "../platform/storage";
import type { IssueAssigneeType, ModelSetting } from "../types";
import { generateUUID } from "../utils";

export interface StartDraft {
  text: string;
  /** The starting point picked; null while only writing. */
  startKey: string | null;
  answers: Record<string, string>;
  /** Areas of an audit that were taken out. */
  skipped: string[];
  /** Outside issues it is linked to. */
  links: string[];
  attachments: DraftUpload[];
  /** Undefined: the studio's own choice. */
  projectId?: string;
  assignee?: { type: IssueAssigneeType; id: string } | null;
  /** The model chosen for it, and the step it is for; absent keeps the step's. */
  model?: { stepKey: string; setting: ModelSetting };
  /** The same for every try of one task, so two clicks or a retry make one. */
  requestKey: string;
  /** It was sent: what is written from now on is another task's, or this one's corrected. */
  sent?: boolean;
}

export const emptyStartDraft = (): StartDraft => ({
  text: "",
  startKey: null,
  answers: {},
  skipped: [],
  links: [],
  attachments: [],
  requestKey: generateUUID(),
});

interface StartDraftState {
  /** By the workflow started in. */
  drafts: Record<string, StartDraft>;
  /** Writes part of a draft, which is created by its first word. */
  edit: (workflowId: string, patch: Partial<StartDraft>) => void;
  /** It goes out. An edit after this takes a new key, so words typed since are never answered with the task made before them. */
  send: (workflowId: string) => void;
  /** Ends the draft the task was made of; one begun meanwhile stays. */
  finish: (workflowId: string, requestKey: string) => void;
}

const STORAGE_KEY = "multica_studio_start_drafts";

export const useStartDraftStore = create<StartDraftState>()(
  persist(
    (set) => ({
      drafts: {},
      edit: (workflowId, patch) =>
        set((s) => {
          const old = s.drafts[workflowId] ?? emptyStartDraft();
          const renewed = old.sent ? { requestKey: generateUUID(), sent: false } : {};
          return { drafts: { ...s.drafts, [workflowId]: { ...old, ...renewed, ...patch } } };
        }),
      send: (workflowId) =>
        set((s) => (s.drafts[workflowId] ? { drafts: { ...s.drafts, [workflowId]: { ...s.drafts[workflowId], sent: true } } } : s)),
      finish: (workflowId, requestKey) =>
        set((s) => {
          if (s.drafts[workflowId]?.requestKey !== requestKey) return s;
          const { [workflowId]: _done, ...drafts } = s.drafts;
          return { drafts };
        }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => createWorkspaceAwareStorage(defaultStorage)),
      partialize: (s) => ({ drafts: s.drafts }),
      // A workspace with nothing stored has no drafts, not the previous one's.
      merge: (persisted, current) => {
        const stored = (persisted as { drafts?: Record<string, Partial<StartDraft>> } | undefined)?.drafts ?? {};
        return {
          ...current,
          drafts: Object.fromEntries(
            Object.entries(stored).map(([id, draft]) => [
              id,
              { ...emptyStartDraft(), ...draft, attachments: normalizeStoredUploads(draft.attachments) },
            ]),
          ),
        };
      },
    },
  ),
);

registerForWorkspaceRehydration(() => useStartDraftStore.persist.rehydrate());

registerDraftCleanup({
  storageKey: STORAGE_KEY,
  workspaceScoped: true,
  resetInMemory: () => useStartDraftStore.setState({ drafts: {} }),
});
