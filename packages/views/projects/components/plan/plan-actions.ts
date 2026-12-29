"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { agentTaskSnapshotKeys } from "@multica/core/agents";
import { ApiError, api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueKeys } from "@multica/core/issues/queries";
import type { Issue } from "@multica/core/types";
import { escapeMarkdownLabel } from "../../../editor/utils/escape-markdown-label";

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

/** The card is not the one the member read. */
export class SpecChanged extends Error {}

/** The request left and no answer came: it may have arrived. */
export const isNoAnswer = (error: unknown): boolean => !(error instanceof ApiError);

/** Posts the approval as the member, addressed to the agent who wrote the spec. */
export function useApproveSpec() {
  const refresh = useRefreshPlan();
  return useMutation({
    // Sent now or not at all: never later, when the network comes back.
    networkMode: "always",
    mutationFn: async ({ issueId, content, key, seen }: { issueId: string; content: string; key: string; seen?: string }) => {
      if (seen !== undefined && ((await api.getIssue(issueId)).description ?? "") !== seen) throw new SpecChanged();
      return api.createComment(issueId, content, undefined, undefined, undefined, undefined, undefined, key);
    },
    onSettled: (_data, _error, { issueId }) => refresh(issueId),
  });
}

export function agentMention(agent: { id: string; name: string }): string {
  return `[@${escapeMarkdownLabel(agent.name)}](mention://agent/${agent.id})`;
}
