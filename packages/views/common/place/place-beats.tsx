"use client";

import { useCallback, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWSEvent } from "@multica/core/realtime";
import { runtimeListOptions } from "@multica/core/runtimes";
import { beatPlace } from "@multica/core/window";
import { agentListOptions } from "@multica/core/workspace/queries";
import type { IssueUpdatedPayload, TaskDispatchPayload, TaskFailedPayload, TaskMessagePayload } from "@multica/core/types";
import { lightOf } from "../soul-light";
import { soulNameOf } from "../soul-shape";

/** Runs remembered, to give a tool call the color of whoever made it. */
const RUNS_KEPT = 200;

/**
 * Turns what really happens into waves: a tool call, a task that changes step,
 * a run that fails. Draws nothing.
 */
export function PlaceBeats({ wsId }: { wsId: string }) {
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const runs = useRef(new Map<string, string>());

  const hueOf = useCallback(
    (taskId: string) => {
      const agent = agents.find((other) => other.id === runs.current.get(taskId));
      // The color this agent has everywhere.
      return agent ? lightOf(agent, soulNameOf(agent, agents, runtimes)).hue : undefined;
    },
    [agents, runtimes],
  );

  const onRun = useCallback((payload: unknown) => {
    const { task_id, agent_id } = payload as TaskDispatchPayload;
    if (!task_id || !agent_id) return;
    runs.current.set(task_id, agent_id);
    if (runs.current.size > RUNS_KEPT) runs.current.delete(runs.current.keys().next().value!);
  }, []);
  const onMessage = useCallback(
    (payload: unknown) => {
      const message = payload as TaskMessagePayload;
      if (message.type !== "tool_use") return;
      beatPlace({ kind: "step", lane: message.issue_id || message.chat_session_id || message.task_id, hue: hueOf(message.task_id) });
    },
    [hueOf],
  );
  const onIssue = useCallback((payload: unknown) => {
    const { issue, status_changed } = payload as IssueUpdatedPayload;
    if (status_changed && issue) beatPlace({ kind: "step", lane: issue.id });
  }, []);
  const onFailed = useCallback((payload: unknown) => {
    const { issue_id, task_id } = payload as TaskFailedPayload;
    beatPlace({ kind: "fail", lane: issue_id || task_id });
  }, []);

  useWSEvent("task:dispatch", onRun);
  useWSEvent("task:running", onRun);
  useWSEvent("task:message", onMessage);
  useWSEvent("issue:updated", onIssue);
  useWSEvent("task:failed", onFailed);
  return null;
}
