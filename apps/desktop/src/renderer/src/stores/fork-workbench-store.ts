// Fork-only lightweight UI store for the Orca-style right Files panel
// and shared selected project/worktree path across Files, Diffs, and Terminal.

import { create } from "zustand";

const PANEL_KEY = "multica_fork_files_panel_open";
const PROJECT_KEY = "multica_fork_selected_project";

interface ForkWorkbenchState {
  filesPanelOpen: boolean;
  selectedProjectPath: string;
  toggleFilesPanel: () => void;
  setFilesPanelOpen: (open: boolean) => void;
  setSelectedProjectPath: (path: string) => void;
}

export const useForkWorkbenchStore = create<ForkWorkbenchState>((set) => ({
  filesPanelOpen: window.localStorage.getItem(PANEL_KEY) === "1",
  selectedProjectPath: window.localStorage.getItem(PROJECT_KEY) || "",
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
  setSelectedProjectPath: (path) => {
    window.localStorage.setItem(PROJECT_KEY, path);
    set({ selectedProjectPath: path });
  },
}));
