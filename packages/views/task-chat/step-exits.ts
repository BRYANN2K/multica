"use client";

/**
 * Where a task can go from its step, and who that would start. The chat's
 * decision card and the views that ask for a verdict read the same answer.
 */

import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { approvalTarget, startedByMove, stepAsk, stepExits } from "@multica/core/projects/plan";
import { projectDetailOptions } from "@multica/core/projects/queries";
import type { Issue, IssueWorkflow } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { laneOf } from "../issues/components/task-flow";

export function useExits(issue: Issue, workflow: IssueWorkflow | null, been: readonly string[]) {
  const wsId = useWorkspaceId();
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const { getActorName } = useActorName();
  const { data: project } = useQuery({ ...projectDetailOptions(wsId, issue.project_id ?? ""), enabled: !!issue.project_id });
  const isAside = (status: string) => categoryOf(status) === "closed";
  const { next, back: declared } = stepExits(workflow, issue.status, isAside);
  // A step that declares no way back still returns to the last step before it the task went through.
  const lane = laneOf(workflow as Parameters<typeof laneOf>[0], issue)?.key;
  const path = (workflow?.steps ?? []).filter((step) => {
    const lanes = (step as { lane_keys?: string[] }).lane_keys;
    return !lane || !lanes?.length || lanes.includes(lane) || step.status_key === issue.status;
  });
  const earlier = new Set(path.slice(0, Math.max(0, path.findIndex((step) => step.status_key === issue.status))).map((step) => step.status_key));
  const back = declared ?? been.findLast((status) => earlier.has(status)) ?? null;
  const starterOf = (status: string) => {
    const who = startedByMove({
      workflow,
      issue,
      status,
      lead: project ? { type: project.lead_type, id: project.lead_id } : null,
      isParked,
      closes: (key) => ["done", "closed"].includes(categoryOf(key)),
    });
    return who ? getActorName(who.type, who.id) : null;
  };
  const target = next && stepAsk(workflow, issue.status, isAside) === "approve" ? approvalTarget(workflow, issue.status, isAside) : null;
  return { next, back, starterOf, target };
}
