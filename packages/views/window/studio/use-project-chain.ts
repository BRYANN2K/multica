"use client";

// What each project's pipeline goes through, said with the studios' names. One
// read for all projects: the pipelines are among the workspace's workflows.

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { stepName } from "@multica/core/factory/step-name";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import type { FactoryStep, Project } from "@multica/core/types";
import { useStatusLabel } from "../../issues/utils/status-label";

/** The names of a project's studios in order; none without a pipeline. */
export function useProjectChain(wsId: string): (project: Pick<Project, "pipeline_workflow_id">) => string[] {
  const { data: workflows } = useQuery(issueWorkflowListOptions(wsId));
  const label = useStatusLabel(wsId);
  return useCallback(
    (project) => {
      const known = new Set(workflows?.map((workflow) => workflow.id));
      const pipeline = workflows?.find((workflow) => workflow.id === project.pipeline_workflow_id);
      return (pipeline?.steps ?? []).flatMap((step: FactoryStep) =>
        step.child_workflow_id && known.has(step.child_workflow_id) ? [stepName(pipeline, step.status_key, label(step.status_key))] : [],
      );
    },
    [workflows, label],
  );
}
