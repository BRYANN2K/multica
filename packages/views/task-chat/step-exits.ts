"use client";

/**
 * How a step that waits for the person can end, worked out once for the chat's
 * card and the studio's header so they never offer different things. A step with
 * a pull request still open ends with its merge: nothing there may say the task
 * is finished while the code is not in.
 */
import { useQuery } from "@tanstack/react-query";
import { issueVersionOptions } from "@multica/core/delivery/queries";
import { versionStops } from "@multica/core/delivery/roads";
import { stepView } from "@multica/core/factory/step-view";
import { workflowForLane } from "@multica/core/factory/task-steps";
import { issuePullRequestsOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { approvalTarget, startedByMove, stepAsk, stepExits } from "@multica/core/projects/plan";
import { projectDetailOptions } from "@multica/core/projects/queries";
import type { GitHubPullRequest, Issue, IssueWorkflow } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { useT } from "../i18n";
import { useTaskStepLabel } from "../issues/utils/step-label";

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
  whole: IssueWorkflow | null,
  /** The statuses the task went through, oldest first. */
  been: readonly string[],
) {
  const wsId = useWorkspaceId();
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const { getActorName } = useActorName();
  const { data: project } = useQuery({ ...projectDetailOptions(wsId, issue.project_id ?? ""), enabled: !!issue.project_id });
  const { pulls, pending } = useUnmergedPulls(issue.id);
  // No button may lead to a step the task's lane skips.
  const workflow = whole && workflowForLane(whole, issue.lane_key, issue.status);
  const isAside = (status: string) => categoryOf(status) === "closed";
  const finishes = (status: string) => ["done", "closed"].includes(categoryOf(status));
  const { next, back: declared } = stepExits(workflow, issue.status, isAside);
  // A step that declares no way back still returns to the last step before it the task went through.
  const path = workflow?.steps ?? [];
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
  // Only a step set to show its review or its release is one: an open pull request alone
  // says nothing of where the work is, and the last step asks for the merge anyway.
  const view = stepView((workflowStep(workflow, issue.status) as { view?: string } | null)?.view, { openPull: false });
  const ends = next === null || finishes(next);
  const merge = pull && (view === "review" || view === "release" || (next !== null && ends)) ? pull : null;
  return { next, back, starterOf, target, merge, unmergedCount: pulls.length, pending, view, ends };
}

/** The branch a version's next promotion arrives on, and what it says: null while the task carries no version. */
export function useDeparture(issue: Issue, enabled = true) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const { data } = useQuery({ ...issueVersionOptions(wsId, issue.id), enabled });
  const version = enabled ? data?.version : undefined;
  const stop = version ? versionStops(version.road, version.arrivals).find((one) => one.state === "next") : undefined;
  if (!stop) return null;
  return {
    label: stop.name ? t(($) => $.version.promote_named, { name: stop.name }) : t(($) => $.version.promote, { branch: stop.branch }),
    question: t(($) => $.version.promote_question, { branch: stop.name ?? stop.branch }),
  };
}

/** What the buttons of a step say: what it does, where the step's view or the version on its road tells. */
export function useExitWords(issue: Issue, { next, back, merge, view }: Pick<ReturnType<typeof useStepExits>, "next" | "back" | "merge" | "view">) {
  const { t } = useT("taskchat");
  const { t: delivery } = useT("delivery");
  const { t: tw } = useT("window");
  const stepName = useTaskStepLabel(issue);
  const departure = useDeparture(issue, view === "release");
  const trying = view === "preview";
  return {
    question: merge
      ? departure
        ? departure.question
        : tw(($) => $.task.merge_first, { number: merge.number })
      : trying
        ? delivery(($) => $.verdict.question)
        : next
          ? t(($) => $.decision.question, { step: stepName(next) })
          : t(($) => $.decision.question_back),
    /** Of the merge; its own words when absent. */
    merge: departure?.label,
    /** The merge sends a version on its road. */
    promotes: !!departure,
    on: !next ? "" : trying ? delivery(($) => $.verdict.fine) : t(($) => $.decision.move, { step: stepName(next) }),
    /** Said beside a button that names no step. */
    onHint: next && trying ? t(($) => $.decision.move, { step: stepName(next) }) : undefined,
    back: !back ? "" : trying ? delivery(($) => $.verdict.redo) : t(($) => $.decision.back, { step: stepName(back) }),
  };
}
