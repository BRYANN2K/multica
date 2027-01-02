"use client";

/** What a studio is for the screens that start or end a task in it. */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { workflowForLane } from "@multica/core/factory/task-steps";
import { projectStudio, resolveProjectWorkflow, workflowNextStatus } from "@multica/core/issue-workflows";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import type { FactoryStep, FactoryWorkflow, IssueAssigneeType, Project, ProjectStudio, StartingPoint } from "@multica/core/types";
import { useStudioList, type Studio } from "../window/studio/use-studios";

const NO_STUDIOS: ProjectStudio[] = [];

/** The projects whose tasks can go through this workflow: theirs, or a studio of their pipeline. */
export function projectsOf(workflows: readonly FactoryWorkflow[], projects: readonly Project[], workflowId: string): Project[] {
  return projects.filter(
    (p) => resolveProjectWorkflow(workflows, p)?.id === workflowId || projectStudio(workflows, p, workflowId) !== null,
  );
}

/** The first step a new task takes on a lane, and who works it when that is somebody in particular. */
export function firstStep(workflow: FactoryWorkflow, laneKey: string | undefined, isParked: (status: string) => boolean): FactoryStep | undefined {
  const lane = laneKey ?? workflow.default_lane_key ?? workflow.lanes?.[0]?.key;
  // `backlog` takes no new task, whatever the workspace says of it: the server skips it too.
  return workflow.steps.find((s) => s.status_key !== "backlog" && !isParked(s.status_key) && (!lane || !s.lane_keys?.length || s.lane_keys.includes(lane)));
}

/** The step a task made from this starting point begins on: the next one where writing it is the whole first step. */
export function beginsOn(workflow: FactoryWorkflow, point: StartingPoint | undefined, { isParked, categoryOf }: Pick<ReturnType<typeof useIssueStatuses>, "isParked" | "categoryOf">): FactoryStep | undefined {
  const first = firstStep(workflow, point?.lane_key, isParked);
  if (!first || !point?.first_step_done) return first;
  const next = workflowNextStatus(workflowForLane(workflow, point.lane_key, first.status_key), first.status_key, categoryOf);
  return workflow.steps.find((s) => s.status_key === next) ?? first;
}

export function useFirstHandler(workflow: FactoryWorkflow, point: StartingPoint | undefined): { type: IssueAssigneeType; id: string } | null {
  const statuses = useIssueStatuses(useWorkspaceId());
  const handler = beginsOn(workflow, point, statuses)?.handler;
  if (!handler?.id || (handler.type !== "agent" && handler.type !== "squad" && handler.type !== "member")) return null;
  return { type: handler.type, id: handler.id };
}

/** The first agent a new task meets on its lane: who reads what is written at the start. */
export function useFirstAgent(workflow: FactoryWorkflow, point: StartingPoint | undefined): { type: IssueAssigneeType; id: string; stepKey: string } | null {
  const statuses = useIssueStatuses(useWorkspaceId());
  const first = beginsOn(workflow, point, statuses);
  const lane = point?.lane_key ?? workflow.default_lane_key ?? workflow.lanes?.[0]?.key;
  for (const step of workflow.steps.slice(first ? workflow.steps.indexOf(first) : 0)) {
    const { type, id } = step.handler;
    const here = !step.optional && (!lane || !step.lane_keys?.length || step.lane_keys.includes(lane));
    if (here && id && (type === "agent" || type === "squad")) return { type, id, stepKey: step.status_key };
  }
  return null;
}

export const startingPoint = (workflow: FactoryWorkflow | null | undefined, key: string | null | undefined): StartingPoint | undefined =>
  key ? workflow?.starting_points?.find((p) => p.key === key) : undefined;

/** The studios of a project's pipeline, in its order; empty without one. */
export function usePipelineStudios(projectId: string | null | undefined): { studios: Studio[]; raw: ProjectStudio[] } {
  const wsId = useWorkspaceId();
  const { data } = useQuery({ ...projectPipelineOptions(wsId, projectId ?? ""), enabled: !!projectId });
  const raw = data?.studios ?? NO_STUDIOS;
  const studios = useStudioList(wsId, raw);
  return useMemo(() => ({ studios, raw }), [studios, raw]);
}

/** The way to audit a studio, when its workflow has one. */
export const auditPoint = (workflow: FactoryWorkflow | null | undefined): StartingPoint | undefined =>
  workflow?.starting_points?.find((p) => !!p.audit);
