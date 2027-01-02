"use client";

/** Where each decision's task stands: its studio and step, as the workspace names them. */

import { useQuery } from "@tanstack/react-query";
import { stepLook } from "@multica/core/factory/step-name";
import { pipelineStudios, taskWorkflow } from "@multica/core/factory/tracks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { paletteColor } from "@multica/core/appearance";
import type { FactoryWorkflow, IssueStatusCategory } from "@multica/core/types";
import { useStatusLabel } from "../../issues/utils/status-label";
import { decisionProject, type Decision } from "../../projects/components/plan/pilot-model";
import type { Plan } from "../../projects/components/plan/use-plan";

export interface DecisionPlace {
  studio: { key: string; name: string; color: string | undefined; category: IssueStatusCategory; icon: string | null } | null;
  step: { key: string; name: string; category: IssueStatusCategory; icon: string | null } | null;
  project: string | null;
}

export function useDecisionPlaces(wsId: string, decisions: readonly Decision[], plan: Plan) {
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const catalog = useIssueStatuses(wsId);
  const label = useStatusLabel(wsId);
  const projects = new Map(plan.projects.map((p) => [p.id, p]));
  // Named only when the list spans several: else it repeats on every line.
  const several = new Set(decisions.map(decisionProject)).size > 1;

  return (decision: Decision): DecisionPlace => {
    const project = projects.get(decisionProject(decision) ?? "");
    const issue = decision.card?.issue;
    const workflow = issue ? taskWorkflow(workflows, project, issue) : null;
    const studio = workflow ? pipelineStudios(workflows, project).find((s) => s.workflow.id === workflow.id) : undefined;
    const pipeline = studio && workflows?.find((w) => w.id === project?.pipeline_workflow_id);
    const look = (flow: typeof workflow | undefined, key: string) =>
      stepLook(flow, key, { key, name: label(key), category: catalog.categoryOf(key), icon: catalog.iconOf(key) });
    return {
      studio: studio ? { ...look(pipeline, studio.key), color: paletteColor(catalog.colorOf(studio.key)) ?? undefined } : null,
      step: issue ? look(workflow, issue.status) : null,
      project: several || !studio ? (project?.title ?? null) : null,
    };
  };
}
