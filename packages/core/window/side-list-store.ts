"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** What a person can choose for the number of agents on screen. */
export const SIDE_AGENT_LIMITS = [4, 6, 10, 20] as const;
/** And for the tasks listed under each project. 0 lists none. */
export const SIDE_TASK_LIMITS = [0, 1, 3, 5] as const;
export const DEFAULT_SIDE_AGENTS = 6;
export const DEFAULT_SIDE_TASKS = 3;

interface SideListState {
  /** Projects folded away in the window's side list, on this computer. */
  folded: Record<string, true>;
  setFolded: (projectId: string, folded: boolean) => void;
  /** The order the person dragged their agents into, by workspace. */
  agentOrder: Record<string, string[]>;
  setAgentOrder: (wsId: string, ids: string[]) => void;
  /** Agents the person pinned: always shown. */
  pinnedAgents: Record<string, true>;
  setAgentPinned: (agentId: string, pinned: boolean) => void;
  agentLimit: number;
  setAgentLimit: (limit: number) => void;
  tasksPerProject: number;
  setTasksPerProject: (limit: number) => void;
  /** Also list under a project the tasks that run. They already show under their agent. */
  runningUnderProjects: boolean;
  setRunningUnderProjects: (on: boolean) => void;
}

const toggled = (record: Record<string, true>, key: string, on: boolean): Record<string, true> => {
  const { [key]: _was, ...rest } = record;
  return on ? { ...rest, [key]: true } : rest;
};

export const useSideListStore = create<SideListState>()(
  persist(
    (set) => ({
      folded: {},
      setFolded: (projectId, folded) => set((state) => ({ folded: toggled(state.folded, projectId, folded) })),
      agentOrder: {},
      setAgentOrder: (wsId, ids) => set((state) => ({ agentOrder: { ...state.agentOrder, [wsId]: ids } })),
      pinnedAgents: {},
      setAgentPinned: (agentId, pinned) => set((state) => ({ pinnedAgents: toggled(state.pinnedAgents, agentId, pinned) })),
      agentLimit: DEFAULT_SIDE_AGENTS,
      setAgentLimit: (agentLimit) => set({ agentLimit }),
      tasksPerProject: DEFAULT_SIDE_TASKS,
      setTasksPerProject: (tasksPerProject) => set({ tasksPerProject }),
      runningUnderProjects: false,
      setRunningUnderProjects: (runningUnderProjects) => set({ runningUnderProjects }),
    }),
    { name: "multica_window_side", storage: createJSONStorage(() => defaultStorage) },
  ),
);
