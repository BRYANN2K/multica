/**
 * Writes of the factory. A draft never touches running tasks; publishing is
 * today's workflow save, with its status mapping. A server without the draft
 * endpoints answers 404: the draft then stays on this device.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "../issues/queries";
import { issueWorkflowKeys } from "../issue-workflows/queries";
import type { FactoryDraft, IssueVerdict } from "../types";
import { factoryKeys } from "./queries";

export type FactoryDraftInput = Omit<FactoryDraft, "updated_at" | "updated_by">;

const draftPath = (workflowId: string) => `/api/issue-workflows/${encodeURIComponent(workflowId)}/draft`;

/** Saves edits without putting them in use. */
export function useSaveFactoryDraft() {
  return useMutation({
    mutationFn: ({ workflowId, ...draft }: { workflowId: string } & FactoryDraftInput) =>
      api.request(draftPath(workflowId), { method: "PUT", body: JSON.stringify(draft) }),
    // Saves of one editor land in the order they were made.
    scope: { id: "factory-draft" },
  });
}

/** Puts the stored draft in use. Rejects like a workflow save. */
export function usePublishFactoryDraft() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ workflowId, status_mapping }: { workflowId: string; status_mapping?: Record<string, string> }) =>
      api.request(`${draftPath(workflowId)}/publish`, { method: "POST", body: JSON.stringify({ status_mapping }) }),
    scope: { id: "factory-draft" },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: issueWorkflowKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: factoryKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    },
  });
}

export function useDiscardFactoryDraft() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ workflowId }: { workflowId: string }) => api.request(draftPath(workflowId), { method: "DELETE" }),
    scope: { id: "factory-draft" },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: issueWorkflowKeys.all(wsId) });
    },
  });
}

export function useSetIssueLane() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId, laneKey }: { issueId: string; laneKey: string | null }) =>
      api.request(`/api/issues/${encodeURIComponent(issueId)}/lane`, { method: "PUT", body: JSON.stringify({ lane_key: laneKey }) }),
    onSettled: (_data, _error, { issueId }) => {
      qc.invalidateQueries({ queryKey: factoryKeys.all(wsId) });
      qc.invalidateQueries({ queryKey: issueKeys.detail(wsId, issueId) });
    },
  });
}

export function useSaveVerdicts() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId, verdicts }: { issueId: string; verdicts: Partial<IssueVerdict>[] }) =>
      api.request(`/api/issues/${encodeURIComponent(issueId)}/verdicts`, { method: "PUT", body: JSON.stringify({ verdicts }) }),
    onSettled: (_data, _error, { issueId }) => {
      qc.invalidateQueries({ queryKey: factoryKeys.verdicts(wsId, issueId) });
    },
  });
}
