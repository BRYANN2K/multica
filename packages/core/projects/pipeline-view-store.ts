"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform/storage";

export const PIPELINE_LAYOUTS = ["tracks", "columns", "list"] as const;
export type PipelineLayout = (typeof PIPELINE_LAYOUTS)[number];

interface PipelineViewState {
  /** How a project's pipeline is read, by project. Kept on this computer. */
  layouts: Readonly<Record<string, PipelineLayout>>;
  /** What is searched for, by project, while the app is open. */
  searches: Readonly<Record<string, string>>;
  setLayout: (projectId: string, layout: PipelineLayout) => void;
  setSearch: (projectId: string, search: string) => void;
}

export const usePipelineViewStore = create<PipelineViewState>()(
  persist(
    (set) => ({
      layouts: {},
      searches: {},
      setLayout: (projectId, layout) => set((s) => ({ layouts: { ...s.layouts, [projectId]: layout } })),
      setSearch: (projectId, search) => set((s) => ({ searches: { ...s.searches, [projectId]: search } })),
    }),
    {
      name: "multica_pipeline_view",
      storage: createJSONStorage(() => defaultStorage),
      partialize: (s) => ({ layouts: s.layouts }),
    },
  ),
);
