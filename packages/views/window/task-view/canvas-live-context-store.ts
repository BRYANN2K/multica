"use client";

/** What a task's view reads of the live selection of its design canvas. */
import { useTaskCanvasLiveStore, type TaskCanvasEntry } from "@multica/core/design-canvas/live-selection-store";
import type { ChatLiveContext } from "../../chat/components/chat-live-context";

export { useTaskCanvasLiveStore };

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
