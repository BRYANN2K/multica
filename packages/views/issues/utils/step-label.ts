"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { namingWorkflow, stepLook, stepName, type NamedSteps } from "@multica/core/factory/step-name";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import type { Issue } from "@multica/core/types";
import { useStatusLabel } from "./status-label";

type Following = Pick<Issue, "workflow_id" | "project_id">;

/** Names the steps of a workflow: a step's own name, else its status's. */
export function useStepLabel(wsId: string, workflow: NamedSteps) {
  const label = useStatusLabel(wsId);
  return useCallback((key: string) => stepName(workflow, key, label(key)), [workflow, label]);
}

/** Names and draws the steps of any task, in the workflow that task follows. */
export function useStepLooks(wsId: string) {
  const label = useStatusLabel(wsId);
  const { data: workflows } = useQuery({ ...issueWorkflowListOptions(wsId), enabled: !!wsId });
  const { data: projects } = useQuery({ ...projectListOptions(wsId), enabled: !!wsId });
  return useCallback(
    (issue: Following, key: string, icon: string | null) =>
      stepLook(namingWorkflow(workflows, projects, issue), key, { name: label(key), icon }),
    [workflows, projects, label],
  );
}

/** `useStepLooks` where only the name shows. */
export function useStepLabels(wsId: string) {
  const look = useStepLooks(wsId);
  return useCallback((issue: Following, key: string) => look(issue, key, null).name, [look]);
}

/** Names the steps of one task. */
export function useTaskStepLabel(issue: Following) {
  const label = useStepLabels(useWorkspaceId());
  const { workflow_id, project_id } = issue;
  return useCallback((key: string) => label({ workflow_id, project_id }, key), [label, workflow_id, project_id]);
}

/** The pipeline of a project, whose steps name its studios. */
export function usePipelineSteps(wsId: string, projectId: string | null | undefined): NamedSteps {
  const { data: workflows } = useQuery({ ...issueWorkflowListOptions(wsId), enabled: !!wsId });
  const { data: projects } = useQuery({ ...projectListOptions(wsId), enabled: !!wsId });
  const id = projectId && projects?.find((p) => p.id === projectId)?.pipeline_workflow_id;
  return id ? workflows?.find((w) => w.id === id) : null;
}
