"use client";

/**
 * Ephemeral in-memory bridge carrying the design canvas's live selection for
 * each task so `TaskChat` (for the composer's live context pill) and
 * `CanvasTaskActions` (mounted either in the canvas bar or the studio header)
 * stay in sync without prop drilling.
 */
import { create } from "zustand";
import type { CanvasFrameSummary, CanvasSelectionSnapshot } from "@multica/core/design-canvas";
import type { ChatLiveContext } from "../../chat/components/chat-live-context";

interface TaskCanvasEntry {
  canvasUrl: string;
  selection: CanvasSelectionSnapshot;
}

interface TaskCanvasLiveState {
  byIssue: Record<string, TaskCanvasEntry>;
  setSelection: (issueId: string, canvasUrl: string, selection: CanvasSelectionSnapshot) => void;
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
        [issueId]: { canvasUrl, selection },
      },
    })),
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

/** Current canvas selection snapshot for a task, or null when not active. */
export function useTaskCanvasEntry(issueId: string): TaskCanvasEntry | null {
  return useTaskCanvasLiveStore((state) => state.byIssue[issueId] ?? null);
}

/**
 * Live context ready to pass directly to `<TaskChat issueId={id} liveContext={...} />`.
 * Returns null when the task's canvas has no valid same-origin address.
 */
export function useTaskCanvasLiveContext(issueId: string): ChatLiveContext | null {
  return useTaskCanvasLiveStore((state) => state.byIssue[issueId]?.selection.liveContext ?? null);
}
