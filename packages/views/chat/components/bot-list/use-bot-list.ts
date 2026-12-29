"use client";

import { useCallback, useMemo } from "react";
import { queryOptions, useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { api } from "@multica/core/api";
import { pendingChatTasksOptions } from "@multica/core/chat/queries";
import { issueDetailOptions, issueKeys } from "@multica/core/issues/queries";
import type { Agent, AgentTask, ChatSession, Issue } from "@multica/core/types";
import { buildBotBlocks, cardIssueIds, type CardLabel } from "./bot-list-model";

const NO_TASKS: AgentTask[] = [];
const NO_ISSUES: Issue[] = [];
const BLOCKED_LIMIT = 200;

/** Every bot's blocked cards in one read. Keyed under the issue tables, so the
 *  events that refresh a table refresh this too. */
export function blockedBotCardsOptions(wsId: string) {
  return queryOptions({
    queryKey: [...issueKeys.tableAll(wsId), "chat-bots"] as const,
    queryFn: () =>
      api.listIssues({ blocked: true, assignee_types: ["agent"], limit: BLOCKED_LIMIT }),
    select: (response) => response.issues,
  });
}

/** Bots, their chats and their cards, each from the cache that already follows it live. */
export function useBotList(wsId: string, agents: readonly Agent[], sessions: readonly ChatSession[]) {
  const snapshot = useQuery(agentTaskSnapshotOptions(wsId));
  const blocked = useQuery(blockedBotCardsOptions(wsId));
  const { data: pending } = useQuery(pendingChatTasksOptions(wsId));

  const tasks = snapshot.data ?? NO_TASKS;
  const issueIds = useMemo(() => cardIssueIds(tasks), [tasks]);
  // A plain record, so an unchanged answer keeps its identity between renders.
  const combine = useCallback(
    (results: UseQueryResult<Issue>[]) => {
      const labels: Record<string, CardLabel> = {};
      results.forEach(({ data }, index) => {
        const id = issueIds[index];
        if (id && data) labels[id] = { identifier: data.identifier, title: data.title };
      });
      return labels;
    },
    [issueIds],
  );
  const labels = useQueries({
    queries: issueIds.map((id) => issueDetailOptions(wsId, id)),
    combine,
  });

  const list = useMemo(
    () =>
      buildBotBlocks({
        agents,
        sessions,
        tasks,
        blockedIssues: blocked.data ?? NO_ISSUES,
        labels,
        answeringSessionIds: new Set((pending?.tasks ?? []).map((task) => task.chat_session_id)),
      }),
    [agents, sessions, tasks, blocked.data, labels, pending],
  );

  return {
    list,
    pendingTasks: pending?.tasks,
    // Rows already on screen outlive a failed refresh.
    cardsFailed: (snapshot.isError && !snapshot.data) || (blocked.isError && !blocked.data),
    retryCards: () => {
      if (snapshot.isError) void snapshot.refetch();
      if (blocked.isError) void blocked.refetch();
    },
  };
}
