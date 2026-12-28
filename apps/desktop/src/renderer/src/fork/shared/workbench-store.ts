// What the workbench is looking at: the Multica project in context, the folder
// picked for it, and how the Files panel is laid out.

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type FilesPanelTab = "files" | "search" | "changes";

export interface ProjectContext {
  projectId: string;
  title: string;
  repoUrls: string[];
  localDirs: string[];
}

interface WorkbenchState {
  /** Null until the project's repositories are known. */
  context: ProjectContext | null;
  /** Last project looked at, so a restart does not jump to another one. */
  lastProjectId: string | null;
  /** Last issue opened in a tab: where review notes go unless told otherwise. */
  lastIssueId: string | null;
  /** Folder picked by hand, per project. Without one the best match is used. */
  roots: Record<string, string>;
  /** Branch browsed per folder. Empty means the files on disk. */
  refs: Record<string, string>;

  panelOpen: boolean;
  panelTab: FilesPanelTab;
  panelWidth: number;

  setContext: (context: ProjectContext) => void;
  setLastIssue: (issueId: string) => void;
  pickRoot: (root: string) => void;
  pickRef: (root: string, ref: string) => void;
  togglePanel: () => void;
  openPanel: (tab: FilesPanelTab) => void;
  setPanelWidth: (width: number) => void;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((item, i) => item === b[i]);

export const useWorkbenchStore = create<WorkbenchState>()(
  persist(
    (set) => ({
      context: null,
      lastProjectId: null,
      lastIssueId: null,
      roots: {},
      refs: {},
      panelOpen: false,
      panelTab: "files",
      panelWidth: 300,

      setContext: (context) =>
        set((state) => {
          const current = state.context;
          const unchanged =
            current?.projectId === context.projectId &&
            current.title === context.title &&
            same(current.repoUrls, context.repoUrls) &&
            same(current.localDirs, context.localDirs);
          return unchanged ? state : { context, lastProjectId: context.projectId };
        }),
      setLastIssue: (lastIssueId) => set({ lastIssueId }),
      pickRoot: (root) =>
        set((state) => ({ roots: { ...state.roots, [state.context?.projectId ?? ""]: root } })),
      pickRef: (root, ref) => set((state) => ({ refs: { ...state.refs, [root]: ref } })),
      togglePanel: () => set((state) => ({ panelOpen: !state.panelOpen })),
      openPanel: (panelTab) => set({ panelTab, panelOpen: true }),
      setPanelWidth: (panelWidth) => set({ panelWidth }),
    }),
    {
      name: "multica_fork_workbench",
      partialize: ({ lastProjectId, roots, panelOpen, panelTab, panelWidth }) => ({
        lastProjectId,
        roots,
        panelOpen,
        panelTab,
        panelWidth,
      }),
    },
  ),
);
