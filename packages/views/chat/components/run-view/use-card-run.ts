"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { issueTasksOptions } from "@multica/core/issues/queries";
import type { AgentTask } from "@multica/core/types";

const ENDED: ReadonlySet<AgentTask["status"]> = new Set(["completed", "failed", "cancelled"]);

export const hasEnded = (task: AgentTask) => ENDED.has(task.status);

const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);

/** The run at work, or the one about to start, or the last one. */
export function currentRun(tasks: readonly AgentTask[], agentId: string | null): AgentTask | null {
  const rank = (task: AgentTask) => (task.status === "running" ? 2 : hasEnded(task) ? 0 : 1);
  let best: AgentTask | null = null;
  for (const task of tasks) {
    if (agentId && task.agent_id !== agentId) continue;
    if (!best || rank(task) > rank(best) || (rank(task) === rank(best) && time(task.created_at) > time(best.created_at))) {
      best = task;
    }
  }
  return best;
}

/**
 * The run shown for a card. It stays the one first opened, so the end of a run
 * or the start of the next never takes the page away from its reader.
 */
export function useCardRun(issueId: string, agentId: string | null) {
  const { data: tasks, isError, refetch } = useQuery(issueTasksOptions(issueId));
  const [pinned, setPinned] = useState<string | null>(null);
  const current = tasks ? currentRun(tasks, agentId) : null;
  const task = tasks?.find((item) => item.id === pinned) ?? current;
  // Read while rendering: the page never draws a run it is about to replace.
  if (task && task.id !== pinned) setPinned(task.id);
  const newer = task && current && current.id !== task.id && time(current.created_at) > time(task.created_at) ? current : null;
  return {
    task,
    /** A run that started after the one shown. */
    newer,
    openNewer: () => newer && setPinned(newer.id),
    loading: !tasks && !isError,
    failed: isError && !tasks,
    retry: () => void refetch(),
  };
}
