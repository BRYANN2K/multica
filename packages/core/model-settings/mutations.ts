import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { factoryKeys } from "../factory/queries";
import { useWorkspaceId } from "../hooks";
import { issueWorkflowKeys } from "../issue-workflows/queries";
import type {
  FactoryStep,
  FactoryWorkflow,
  IssueWorkflow,
  IssueWorkflowStepInput,
  ListIssueWorkflowsResponse,
  ModelSetting,
} from "../types";

/** The task's model on the step it is on; null follows the workflow again. */
export function useSetTaskModelSetting() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId, setting, statusKey }: { issueId: string; setting: ModelSetting | null; statusKey: string }) =>
      api.setIssueModelSetting(issueId, setting, statusKey),
    onSuccess: (saved, { issueId }) => {
      qc.setQueryData(factoryKeys.modelSettings(wsId, issueId), saved);
    },
    onSettled: (_data, _error, { issueId }) => {
      void qc.invalidateQueries({ queryKey: factoryKeys.modelSettings(wsId, issueId) });
    },
  });
}

/** What one write changes of a step's model fields; a field left out is kept. */
export interface StepModelChange {
  /** null clears. */
  model_setting?: ModelSetting | null;
  lane_models?: Record<string, ModelSetting>;
  code_role?: string;
}

export interface WorkflowModelChange {
  steps?: Record<string, StepModelChange>;
  verify_other_model?: boolean;
}

/**
 * The steps as they are, plus the change. The other fields of a step are left
 * out, which keeps them.
 */
export function modelStepInputs(
  steps: readonly FactoryStep[],
  changes: Record<string, StepModelChange>,
): IssueWorkflowStepInput[] {
  return steps.map((step) => {
    const change = changes[step.status_key];
    return {
      status_key: step.status_key,
      handler: step.handler,
      instructions: step.instructions,
      next_status_key: step.next_status_key,
      back_status_key: step.back_status_key,
      route_by_instructions: step.route_by_instructions,
      ...(change && "model_setting" in change ? { model_setting: change.model_setting ?? {} } : {}),
      ...(change?.lane_models ? { lane_models: change.lane_models } : {}),
      ...(change?.code_role !== undefined ? { code_role: change.code_role } : {}),
    };
  });
}

/**
 * Saves the model settings of a workflow, over the version they were read from.
 * The same write as any edit of the workflow, so the same rights.
 */
export function useSaveWorkflowModels() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ workflow, change }: { workflow: FactoryWorkflow; change: WorkflowModelChange }) =>
      api.updateIssueWorkflow(workflow.id, {
        steps: modelStepInputs(workflow.steps, change.steps ?? {}),
        verify_other_model: change.verify_other_model,
        base_version: workflow.version,
      }),
    // Writes of one screen land in the order they were made.
    scope: { id: "workflow-models" },
    onSuccess: (saved) => {
      if (!saved.id) return;
      qc.setQueryData<ListIssueWorkflowsResponse>(issueWorkflowKeys.list(wsId), (old) =>
        old && {
          ...old,
          workflows: old.workflows.map((w) => (w.id === saved.id ? (saved as IssueWorkflow) : w)),
        },
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: issueWorkflowKeys.all(wsId) });
    },
  });
}
