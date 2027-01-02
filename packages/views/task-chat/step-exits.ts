"use client";

/**
 * How a step that waits for the person can end, worked out once for the chat's
 * card and the studio's header so they never offer different things. A step with
 * a pull request still open ends with its merge: nothing there may say the task
 * is finished while the code is not in.
 */
import { useQuery } from "@tanstack/react-query";
import { stepView } from "@multica/core/factory/step-view";
import { issuePullRequestsOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { approvalTarget, startedByMove, stepAsk, stepExits } from "@multica/core/projects/plan";
import { projectDetailOptions } from "@multica/core/projects/queries";
import type { GitHubPullRequest, Issue, IssueWorkflow } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { laneOf } from "../issues/components/task-flow";

/** The pull requests of a task that are not merged and not given up. */
export function unmerged(pulls: readonly GitHubPullRequest[]): GitHubPullRequest[] {
  // Open before draft: that one is ready to merge.
  return [...pulls.filter((pr) => pr.state === "open"), ...pulls.filter((pr) => pr.state === "draft")];
}

export function useUnmergedPulls(issueId: string, enabled = true) {
  const query = useQuery({ ...issuePullRequestsOptions(issueId), enabled });
  return { pulls: unmerged(query.data?.pull_requests ?? []), pending: enabled && query.isPending };
}

export function useStepExits(
  issue: Issue,
  workflow: IssueWorkflow | null,
  /** The statuses the task went through, oldest first. */
  been: readonly string[],
) {
  const wsId = useWorkspaceId();
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const { getActorName } = useActorName();
  const { data: project } = useQuery({ ...projectDetailOptions(wsId, issue.project_id ?? ""), enabled: !!issue.project_id });
  const { pulls, pending } = useUnmergedPulls(issue.id);
  const isAside = (status: string) => categoryOf(status) === "closed";
  const finishes = (status: string) => ["done", "closed"].includes(categoryOf(status));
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
      closes: finishes,
    });
    return who ? getActorName(who.type, who.id) : null;
  };
  const target = next && stepAsk(workflow, issue.status, isAside) === "approve" ? approvalTarget(workflow, issue.status, isAside) : null;
  const pull = pulls[0] ?? null;
  // Only a step set to show its review is one: an open pull request alone says
  // nothing of where the work is, and the last step asks for the merge anyway.
  const reviewing = stepView((workflowStep(workflow, issue.status) as { view?: string } | null)?.view, { openPull: false }) === "review";
  const merge = pull && (reviewing || (next !== null && finishes(next))) ? pull : null;
  return { next, back, starterOf, target, merge, unmergedCount: pulls.length, pending };
}
