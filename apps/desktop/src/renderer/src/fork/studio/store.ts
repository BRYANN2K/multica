// What the Studio page shows now. Nothing here outlives the window: how each
// studio is split is kept by `useStudioStore`, and the address says the task.

import { create } from "zustand";
import type { FileTarget } from "../shared/open-tab";

/** What the viewer shows: the step's own view, the task sheet, or a tool in their place. */
export type Shown = "view" | "sheet" | "changes" | "files" | "browser" | "terminal";

/** A passed step looked at. It holds only while the task stays where it was. */
export interface Look {
  issueId: string;
  status: string;
  step: string;
}

/** Where on the page a web page is drawn, and for which task. */
export interface BrowserSlot {
  browserId: string;
  issueId: string;
  element: HTMLElement;
}

interface StudioPageState {
  /** A tool is kept from one task of a studio to the next, so that the same one is read for each. */
  shown: Shown;
  look: Look | null;
  /** The file read in the files tool, by task. */
  files: Record<string, FileTarget>;
  slot: BrowserSlot | null;
  /** The task in hand and its studio; null where there is none. */
  at: { issueId: string; workflowId: string } | null;
  /** What the page in front answers to, from outside of it; null on any other page. */
  page: { open: (shown: Shown) => void; toggleChat: () => void } | null;
  /** The map and the start of a task take the whole width: no rail beside them. */
  bare: boolean;
  setBare: (bare: boolean) => void;
  show: (shown: Shown) => void;
  /** Another task is in hand: its sheet, and a tool of another studio, give way to its step's view. */
  enter: (issueId: string, workflowId: string) => void;
  lookAt: (look: Look | null) => void;
  readFile: (issueId: string, file: FileTarget) => void;
  setSlot: (slot: BrowserSlot | null) => void;
  setPage: (page: StudioPageState["page"]) => void;
}

/** What the viewer shows for a task, from what it showed for the one before. */
export const shownIn = ({ at, shown }: Pick<StudioPageState, "at" | "shown">, issueId: string, workflowId: string): Shown =>
  !at || (at.workflowId === workflowId && (at.issueId === issueId || shown !== "sheet")) ? shown : "view";

export const useStudioPage = create<StudioPageState>()((set) => ({
  shown: "view",
  look: null,
  files: {},
  slot: null,
  at: null,
  page: null,
  bare: false,
  setBare: (bare) => set({ bare }),
  show: (shown) => set({ shown }),
  enter: (issueId, workflowId) =>
    set(({ at, shown }) => {
      if (at?.issueId === issueId && at.workflowId === workflowId) return {};
      return { at: { issueId, workflowId }, shown: shownIn({ at, shown }, issueId, workflowId) };
    }),
  lookAt: (look) => set({ look }),
  readFile: (issueId, file) => set((state) => ({ files: { ...state.files, [issueId]: file } })),
  setSlot: (slot) => set({ slot }),
  setPage: (page) => set({ page }),
}));

/** The tabs that hold a task's own terminal and page carry its id. */
export const taskToolId = (issueId: string) => `task-${issueId}`;

/** Whether a tab holds a tool of a task: the Studio page shows it in its viewer, so no strip lists it. */
export const isTaskTool = (url: string): boolean => /\/(?:browser|terminal)\/task-[^/?]+/.test(url);
