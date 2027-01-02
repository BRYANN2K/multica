/**
 * Ephemeral in-memory bridge carrying the design canvas's live selection for
 * each task so `TaskChat` (for the composer's live context pill) and
 * `CanvasTaskActions` (mounted either in the canvas bar or the studio header)
 * stay in sync without prop drilling.
 */
import { create } from "zustand";
import type { CanvasFrameSummary } from "./schemas";
import type { CanvasSelectionSnapshot } from "./selection";

export interface TaskCanvasEntry {
  canvasUrl: string;
  selection: CanvasSelectionSnapshot;
  /** The canvas cannot be reached or has stopped. */
  unavailable?: boolean;
}

interface TaskCanvasLiveState {
  byIssue: Record<string, TaskCanvasEntry>;
  setSelection: (issueId: string, canvasUrl: string, selection: CanvasSelectionSnapshot) => void;
  setUnavailable: (issueId: string, unavailable: boolean) => void;
  updateFrame: (issueId: string, frame: CanvasFrameSummary) => void;
  clearIssue: (issueId: string) => void;
  reset: () => void;
}

export const useTaskCanvasLiveStore = create<TaskCanvasLiveState>((set) => ({
  byIssue: {},
  setSelection: (issueId, canvasUrl, selection) =>
    set((state) => ({
      byIssue: {
        ...state.byIssue,
        [issueId]: { ...state.byIssue[issueId], canvasUrl, selection },
      },
    })),
  setUnavailable: (issueId, unavailable) =>
    set((state) => {
      const existing = state.byIssue[issueId];
      return existing && !!existing.unavailable !== unavailable ? { byIssue: { ...state.byIssue, [issueId]: { ...existing, unavailable } } } : state;
    }),
  updateFrame: (issueId, frame) =>
    set((state) => {
      const existing = state.byIssue[issueId];
      if (!existing || existing.selection.location?.frameId !== frame.id) return state;
      return {
        byIssue: {
          ...state.byIssue,
          [issueId]: {
            ...existing,
            selection: {
              ...existing.selection,
              frame,
              signedOut: false,
            },
          },
        },
      };
    }),
  clearIssue: (issueId) =>
    set((state) => {
      if (!(issueId in state.byIssue)) return state;
      const next = { ...state.byIssue };
      delete next[issueId];
      return { byIssue: next };
    }),
  reset: () => set({ byIssue: {} }),
}));
