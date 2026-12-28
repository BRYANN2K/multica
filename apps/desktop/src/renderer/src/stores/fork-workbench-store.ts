// Fork-only lightweight UI store for the Orca-style right Files panel
// and shared active Multica project + resolved repo/worktree state across
// Files, Diffs, File Viewer, and Terminal.

import { create } from "zustand";
import type { ForkProjectEntry } from "@shared/fork-workbench";

const PANEL_KEY = "multica_fork_files_panel_open";
const PROJECT_PATH_KEY = "multica_fork_selected_project";
const MULTICA_PROJECT_ID_KEY = "multica_fork_active_multica_project_id";

interface ForkWorkbenchState {
  filesPanelOpen: boolean;
  /** Currently selected Multica project UUID (from active project/issue tab). */
  activeMulticaProjectId: string | null;
  activeMulticaProjectTitle: string;
  activeMulticaProjectIcon: string | null;
  /** Resolved git/folder sources strictly belonging to the active Multica project. */
  projectSources: ForkProjectEntry[];
  projectSourcesLoading: boolean;
  /** Optional full list of discovered sources (used only when showAllSources is toggled). */
  allSources: ForkProjectEntry[];
  showAllSources: boolean;
  /** Active source path (local checkout, worktree, or bare git cache). */
  selectedProjectPath: string;
  /** Active git ref when browsing a bare git cache (empty = default ref). */
  selectedRef: string;
  /** Incremented after Fetch or Add Folder to re-resolve sources. */
  sourcesVersion: number;

  toggleFilesPanel: () => void;
  setFilesPanelOpen: (open: boolean) => void;
  setActiveMulticaProject: (project: {
    id: string | null;
    title: string;
    icon: string | null;
  }) => void;
  setProjectSources: (sources: ForkProjectEntry[]) => void;
  setProjectSourcesLoading: (loading: boolean) => void;
  setAllSources: (sources: ForkProjectEntry[]) => void;
  setShowAllSources: (show: boolean) => void;
  setSelectedProjectPath: (path: string) => void;
  setSelectedRef: (ref: string) => void;
  bumpSourcesVersion: () => void;
}

export const useForkWorkbenchStore = create<ForkWorkbenchState>((set) => ({
  filesPanelOpen: window.localStorage.getItem(PANEL_KEY) === "1",
  activeMulticaProjectId: window.localStorage.getItem(MULTICA_PROJECT_ID_KEY) || null,
  activeMulticaProjectTitle: "",
  activeMulticaProjectIcon: null,
  projectSources: [],
  projectSourcesLoading: false,
  allSources: [],
  showAllSources: false,
  selectedProjectPath: window.localStorage.getItem(PROJECT_PATH_KEY) || "",
  selectedRef: "",
  sourcesVersion: 0,

  toggleFilesPanel: () =>
    set((s) => {
      const next = !s.filesPanelOpen;
      window.localStorage.setItem(PANEL_KEY, next ? "1" : "0");
      return { filesPanelOpen: next };
    }),
  setFilesPanelOpen: (open) => {
    window.localStorage.setItem(PANEL_KEY, open ? "1" : "0");
    set({ filesPanelOpen: open });
  },
  setActiveMulticaProject: ({ id, title, icon }) =>
    set((s) => {
      const changed = s.activeMulticaProjectId !== id;
      if (id) {
        window.localStorage.setItem(MULTICA_PROJECT_ID_KEY, id);
      } else {
        window.localStorage.removeItem(MULTICA_PROJECT_ID_KEY);
      }
      return {
        activeMulticaProjectId: id,
        activeMulticaProjectTitle: title,
        activeMulticaProjectIcon: icon,
        ...(changed ? { showAllSources: false, selectedRef: "" } : {}),
      };
    }),
  setProjectSources: (projectSources) => set({ projectSources }),
  setProjectSourcesLoading: (projectSourcesLoading) => set({ projectSourcesLoading }),
  setAllSources: (allSources) => set({ allSources }),
  setShowAllSources: (showAllSources) => set({ showAllSources }),
  setSelectedProjectPath: (path) => {
    window.localStorage.setItem(PROJECT_PATH_KEY, path);
    set({ selectedProjectPath: path, selectedRef: "" });
  },
  setSelectedRef: (selectedRef) => set({ selectedRef }),
  bumpSourcesVersion: () => set((s) => ({ sourcesVersion: s.sourcesVersion + 1 })),
}));
