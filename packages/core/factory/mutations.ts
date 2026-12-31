import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "../issues/queries";
import { issueWorkflowKeys } from "../issue-workflows/queries";
import type { FactoryWorkflow } from "../types/factory";
import type { IssueWorkflow, ListIssueWorkflowsResponse } from "../types";
import { factoryKeys } from "./queries";
import type { DraftStamp, FactoryDraftInput, IssueVerdictInput } from "./types";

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

/**
 * Saves edits without putting them in use. `stamp` is read when the request
 * leaves and written when it lands, so queued saves of one editor follow each
 * other while anyone else's draft refuses them.
 */
export function useSaveFactoryDraft() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  const store = useStoreWorkflow();
  return useMutation({
    mutationFn: async ({ workflowId, stamp, ...draft }: { workflowId: string; stamp?: DraftStamp } & FactoryDraftInput) => {
      const saved = await api.saveFactoryDraft(workflowId, draft, stamp?.current);
      if (stamp) stamp.current = saved.draft?.updated_at ?? stamp.current;
      return saved;
    },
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
    mutationFn: ({
      workflowId,
      ...data
    }: {
      workflowId: string;
      status_mapping?: Record<string, string>;
      draft_version?: string;
    }) => api.publishFactoryDraft(workflowId, data),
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
    mutationFn: ({ workflowId, stamp }: { workflowId: string; stamp?: DraftStamp }) =>
      api.discardFactoryDraft(workflowId, stamp?.current),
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

/**
 * Lets a task held by its returns limit go again. Rejects with `issue_not_held`
 * when someone already did.
 */
export function useReleaseIssueHold() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId }: { issueId: string }) => api.releaseIssueHold(issueId),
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
