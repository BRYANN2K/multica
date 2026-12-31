/**
 * What this person last looked at in the factory, per workspace, and the drafts
 * they are editing. The server keeps drafts too; the local copy means an edit
 * is never lost to a failed save, a server without drafts or a closed window.
 */

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform/storage";
import type { FactoryDraft } from "../types/factory";

export type FactoryLayout = "map" | "board" | "list";

export interface LocalFactoryDraft {
  draft: Omit<FactoryDraft, "updated_at" | "updated_by">;
  /** The workflow `version` the edit started from. */
  base: string;
  /** `updated_at` of the server draft this copy was made on top of; "" when none. */
  stamp?: string;
  /** When this device last changed it. */
  changed: string;
}

interface FactoryUiState {
  layout: Record<string, FactoryLayout>;
  workflow: Record<string, string>;
  /** The project the factory is filtered on, per workspace; absent for all. */
  project: Record<string, string>;
  drafts: Record<string, LocalFactoryDraft>;
  days: number;
  setLayout: (wsId: string, layout: FactoryLayout) => void;
  setWorkflow: (wsId: string, workflowId: string) => void;
  setProject: (wsId: string, projectId: string | null) => void;
  setDraft: (key: string, draft: LocalFactoryDraft | null) => void;
  setDays: (days: number) => void;
}

/** Drafts are kept per workspace and workflow; a new factory uses `new`. */
export const factoryDraftKey = (wsId: string, workflowId: string | null) => `${wsId}:${workflowId ?? "new"}`;

export const useFactoryUiStore = create<FactoryUiState>()(
  persist(
    (set) => ({
      layout: {},
      workflow: {},
      project: {},
      drafts: {},
      days: 30,
      setLayout: (wsId, layout) => set((s) => ({ layout: { ...s.layout, [wsId]: layout } })),
      setWorkflow: (wsId, workflowId) => set((s) => ({ workflow: { ...s.workflow, [wsId]: workflowId } })),
      setProject: (wsId, projectId) =>
        set((s) => {
          const project = { ...s.project };
          if (projectId) project[wsId] = projectId;
          else delete project[wsId];
          return { project };
        }),
      setDraft: (key, draft) =>
        set((s) => {
          const drafts = { ...s.drafts };
          if (draft) drafts[key] = draft;
          else delete drafts[key];
          return { drafts };
        }),
      setDays: (days) => set({ days }),
    }),
    { name: "multica_factory_ui", storage: createJSONStorage(() => defaultStorage) },
  ),
);
