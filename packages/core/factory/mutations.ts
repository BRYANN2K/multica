import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "../issues/queries";
import { issueWorkflowKeys } from "../issue-workflows/queries";
import type { FactoryWorkflow } from "../types/factory";
import type { IssueWorkflow, ListIssueWorkflowsResponse } from "../types";
import { factoryKeys } from "./queries";
import type { FactoryDraftInput, IssueVerdictInput } from "./types";

/** Writes the saved workflow into the list, so the editor repaints at once. */
function useStoreWorkflow() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return (saved: FactoryWorkflow) => {
    if (!saved.id) return;
    qc.setQueryData<ListIssueWorkflowsResponse>(issueWorkflowKeys.list(wsId), (old) =>
      old && {
        ...old,
        workflows: old.workflows.map((w) => (w.id === saved.id ? (saved as IssueWorkflow) : w)),
      },
    );
  };
}

/** Saves edits without putting them in use. */
export function useSaveFactoryDraft() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  const store = useStoreWorkflow();
  return useMutation({
    mutationFn: ({ workflowId, ...draft }: { workflowId: string } & FactoryDraftInput) =>
      api.saveFactoryDraft(workflowId, draft),
    // Saves of one editor land in the order they were made.
    scope: { id: "factory-draft" },
    onSuccess: store,
    onError: () => {
      void qc.invalidateQueries({ queryKey: issueWorkflowKeys.all(wsId) });
    },
  });
}

/**
 * Puts the draft in use. Rejects like a workflow save: an `ApiError` with code
 * `workflow_status_mapping_required` carries the plan of the tasks to move.
 */
export function usePublishFactoryDraft() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  const store = useStoreWorkflow();
  return useMutation({
    mutationFn: ({ workflowId, status_mapping }: { workflowId: string; status_mapping?: Record<string, string> }) =>
      api.publishFactoryDraft(workflowId, { status_mapping }),
    scope: { id: "factory-draft" },
    onSuccess: store,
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
  const store = useStoreWorkflow();
  return useMutation({
    mutationFn: ({ workflowId }: { workflowId: string }) => api.discardFactoryDraft(workflowId),
    scope: { id: "factory-draft" },
    onSuccess: store,
    onError: () => {
      void qc.invalidateQueries({ queryKey: issueWorkflowKeys.all(wsId) });
    },
  });
}

export function useSetIssueLane() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId, laneKey }: { issueId: string; laneKey: string | null }) =>
      api.setIssueLane(issueId, laneKey),
    onSettled: (_data, _error, { issueId }) => {
      void qc.invalidateQueries({ queryKey: issueKeys.detail(wsId, issueId) });
      void qc.invalidateQueries({ queryKey: factoryKeys.all(wsId) });
    },
  });
}

export function useSaveVerdicts() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId, verdicts }: { issueId: string; verdicts: IssueVerdictInput[] }) =>
      api.saveIssueVerdicts(issueId, verdicts),
    onSettled: (_data, _error, { issueId }) => {
      void qc.invalidateQueries({ queryKey: factoryKeys.verdicts(wsId, issueId) });
      void qc.invalidateQueries({ queryKey: factoryKeys.cardFactLists(wsId) });
    },
  });
}
