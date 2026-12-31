"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentTaskSnapshotKeys } from "@multica/core/agents";
import { ApiError, api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueKeys } from "@multica/core/issues/queries";
import type { Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { agentListOptions } from "@multica/core/workspace/queries";
import { escapeMarkdownLabel } from "../../../editor/utils/escape-markdown-label";
import type { Plan } from "./use-plan";

/** Starts `agentId` on a card: again when it has the card, else by giving it the card. */
export async function startAgent(issue: Pick<Issue, "id" | "assignee_type" | "assignee_id">, agentId: string): Promise<void> {
  if (issue.assignee_type === "agent" && issue.assignee_id === agentId) await api.rerunIssue(issue.id);
  else await api.updateIssue(issue.id, { assignee_type: "agent", assignee_id: agentId });
}

export function useRefreshPlan() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return (issueId: string) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: issueKeys.tableAll(wsId) }),
      qc.invalidateQueries({ queryKey: issueKeys.detail(wsId, issueId) }),
      qc.invalidateQueries({ queryKey: issueKeys.timeline(issueId) }),
      qc.invalidateQueries({ queryKey: agentTaskSnapshotKeys.all(wsId) }),
    ]);
}

/** The name of who starts if the task moves to `status`, for the button that moves it. Null when nobody does. */
export function useStarterName(plan: Pick<Plan, "startedBy">): (issue: Issue, status: string) => string | null {
  const wsId = useWorkspaceId();
  const { getActorName } = useActorName();
  const { data: agents } = useQuery(agentListOptions(wsId));
  return (issue, status) => {
    const who = plan.startedBy(issue, status);
    if (!who) return null;
    // The server starts no agent that is archived or has no machine.
    const agent = who.type === "agent" ? agents?.find((a) => a.id === who.id) : undefined;
    if (agent && (agent.archived_at || !agent.runtime_id)) return null;
    return getActorName(who.type, who.id);
  };
}

export function useStartAgent() {
  const refresh = useRefreshPlan();
  return useMutation({
    mutationFn: ({ issue, agentId }: { issue: Issue; agentId: string }) => startAgent(issue, agentId),
    onSettled: (_data, _error, { issue }) => refresh(issue.id),
  });
}

/** Moves a card out of the backlog, to the first step of its workflow. */
export function useAskForSpec() {
  const refresh = useRefreshPlan();
  return useMutation({
    mutationFn: ({ issueId, status }: { issueId: string; status: string }) => api.updateIssue(issueId, { status }),
    onSettled: (_data, _error, { issueId }) => refresh(issueId),
  });
}

/**
 * Everyone a comment on the task would wake: whom it names, the owner, a
 * squad's lead. Passed back as suppressed when a move follows the comment, so
 * that the move alone starts a run.
 */
export async function wokenBy(issue: Pick<Issue, "id" | "assignee_type" | "assignee_id">, content: string): Promise<string[]> {
  const woken = await api.previewCommentTriggers(issue.id, content).catch(() => ({ agents: [] }));
  const owner = issue.assignee_type === "agent" && issue.assignee_id ? [issue.assignee_id] : [];
  const named = [...content.matchAll(/mention:\/\/agent\/([^)]+)/g)].map((match) => match[1]!);
  return [...new Set([...woken.agents.map((agent) => agent.id), ...owner, ...named])];
}

/** The card is not the one the member read. */
export class SpecChanged extends Error {}

/** The comment was posted, and the server refused to move the task. */
export class NotMoved extends Error {}

/** The request left and no answer came: it may have arrived. */
export const isNoAnswer = (error: unknown): boolean => !(error instanceof ApiError || error instanceof NotMoved);

/**
 * Posts the approval as the member and, with `move`, sends the task on to that
 * status. Moving it is what starts the next step's run, so the comment starts
 * none: one approval gives one run.
 */
export function useApproveSpec() {
  const refresh = useRefreshPlan();
  return useMutation({
    // Sent now or not at all: never later, when the network comes back.
    networkMode: "always",
    mutationFn: async ({ issueId, content, key, seen, move }: { issueId: string; content: string; key: string; seen?: string; move?: string }) => {
      let quiet: string[] | undefined;
      if (seen !== undefined) {
        const issue = await api.getIssue(issueId);
        if ((issue.description ?? "") !== seen) throw new SpecChanged();
        if (move) quiet = await wokenBy(issue, content);
      }
      // Both can be tried again: the key posts once, and moving twice moves once.
      await api.createComment(issueId, content, undefined, undefined, undefined, quiet, undefined, key);
      if (!move) return;
      try {
        await api.updateIssue(issueId, { status: move });
      } catch (error) {
        throw error instanceof ApiError ? new NotMoved(error.message) : error;
      }
    },
    onSettled: (_data, _error, { issueId }) => refresh(issueId),
  });
}

export function agentMention(target: { type?: "agent" | "squad"; id: string; name: string }): string {
  return `[@${escapeMarkdownLabel(target.name)}](mention://${target.type ?? "agent"}/${target.id})`;
}
