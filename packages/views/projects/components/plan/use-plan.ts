"use client";

import { useEffect, useMemo, useState } from "react";
import { queryOptions, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useAuthStore } from "@multica/core/auth";
import { issuePullRequestSummariesOptions } from "@multica/core/github/queries";
import { inboxListOptions } from "@multica/core/inbox/queries";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueWorkflowListOptions, resolveProjectWorkflow, defaultWorkflow } from "@multica/core/issue-workflows/queries";
import { listAllIssues } from "@multica/core/issues/list-all";
import { issueKeys } from "@multica/core/issues/queries";
import { projectListOptions } from "@multica/core/projects";
import { isDecision } from "@multica/core/projects/decisions";
import { cardOwner, workflowStep, type CardOwner } from "@multica/core/projects/owner";
import { entryStep, planCard, type PlanCard } from "@multica/core/projects/plan";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { AgentTask, Issue, IssuePullRequestSummary, IssueWorkflow, IssueWorkflowStep, Project } from "@multica/core/types";
import { useV1WaitingIssues } from "../../../inbox/components/use-v1-waiting-issues";

const TICK_MS = 30_000;

const firstPages = new WeakSet<readonly Issue[]>();

/** The cards read so far are only the first of them. */
export const isFirstPage = (issues: readonly Issue[] | undefined) => !!issues && firstPages.has(issues);

/** Every open card of the workspace. Under the table keys, so each change of a card refreshes it. */
export function openIssuesOptions(wsId: string) {
  const queryKey = [...issueKeys.tableAll(wsId), "plan"] as const;
  return queryOptions({
    queryKey,
    queryFn: ({ client }) =>
      listAllIssues({ status_categories: ["unstarted", "started"] }, (first) => {
        // Only when nothing is shown yet: a list never shrinks while it is read again.
        if (client.getQueryData(queryKey) !== undefined) return;
        firstPages.add(first);
        client.setQueryData<Issue[]>(queryKey, first);
      }),
    enabled: !!wsId,
  });
}

/** The parts of the page that can fail alone. */
export type PlanPart = "runs" | "waits" | "workflows" | "projects" | "questions" | "pulls";

export interface Plan {
  cards: PlanCard[];
  owners: ReadonlyMap<string, CardOwner>;
  tasksByIssue: ReadonlyMap<string, AgentTask[]>;
  pullsByIssue: Readonly<Record<string, readonly IssuePullRequestSummary[]>>;
  /** The question to answer on each card, by card. */
  questionByIssue: ReadonlyMap<string, string>;
  projects: readonly Project[];
  workflowOf: (issue: Issue) => IssueWorkflow | null;
  /** Where a card goes when it leaves the backlog. */
  entryOf: (issue: Issue) => IssueWorkflowStep | null;
  missing: PlanPart[];
  /** True until every card was read: `cards` may already hold the first of them. */
  loading: boolean;
  /** The cards themselves could not be read: there is nothing to show. */
  failed: boolean;
  /** The server stopped answering: when the cards shown were read. */
  silentSince: number | null;
  retry: () => void;
  now: number;
}

const EMPTY_TASKS: AgentTask[] = [];
const EMPTY_ISSUES: Issue[] = [];
const EMPTY_PROJECTS: Project[] = [];
const EMPTY_PULLS = {};

type Load = Pick<UseQueryResult, "data" | "isError" | "isPending">;
const down = (q: Load) => q.isError && q.data === undefined;
const pending = (q: Load) => q.isPending && !q.isError;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Everything the Plan page knows, from data the app already keeps up to date. */
export function usePlan(wsId: string, enabled = true): Plan {
  const id = enabled ? wsId : "";
  const on = id !== "";
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const issues = useQuery(openIssuesOptions(id));
  const runs = useQuery({ ...agentTaskSnapshotOptions(id), enabled: on });
  const workflows = useQuery({ ...issueWorkflowListOptions(id), enabled: on });
  const projects = useQuery({ ...projectListOptions(id), enabled: on });
  const inbox = useQuery({ ...inboxListOptions(id), enabled: on });
  const pulls = useQuery(issuePullRequestSummariesOptions(id));
  const waits = useV1WaitingIssues(id, on);
  const statuses = useIssueStatuses(id);
  const now = useNow();
  const label = usePlanStore((s) => s.settings.decisionLabel);
  const nobodyAfter = usePlanStore((s) => s.settings.nobodyAfterMinutes) * 60_000;

  const tasksByIssue = useMemo(() => {
    const map = new Map<string, AgentTask[]>();
    for (const task of runs.data ?? EMPTY_TASKS) {
      if (!task.issue_id) continue;
      const list = map.get(task.issue_id);
      if (list) list.push(task);
      else map.set(task.issue_id, [task]);
    }
    return map;
  }, [runs.data]);

  const questionByIssue = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of inbox.data ?? []) {
      if (item.type !== "agent_question" || item.archived || !item.issue_id || map.has(item.issue_id)) continue;
      map.set(item.issue_id, item.details?.comment_id ?? "");
    }
    return map;
  }, [inbox.data]);

  const workflowOf = useMemo(() => {
    const byId = new Map((projects.data ?? EMPTY_PROJECTS).map((p) => [p.id, p]));
    return (issue: Issue) =>
      issue.project_id
        ? resolveProjectWorkflow(workflows.data, byId.get(issue.project_id))
        : defaultWorkflow(workflows.data);
  }, [projects.data, workflows.data]);

  const { isParked } = statuses;
  const { waitingByIssueId, failed: waitsFailed, isLoading: waitsLoading } = waits;
  const pullsByIssue = pulls.data ?? EMPTY_PULLS;
  // Without all of these, "nobody" would be a guess.
  const known = !waitsFailed && !waitsLoading && !!runs.data && !!workflows.data && !!projects.data;

  const { cards, owners } = useMemo(() => {
    const owners = new Map<string, CardOwner>();
    const cards = (issues.data ?? EMPTY_ISSUES).map((issue) => {
      const workflow = workflowOf(issue);
      const owner = cardOwner({
        issue,
        step: workflowStep(workflow, issue.status),
        tasks: tasksByIssue.get(issue.id) ?? EMPTY_TASKS,
        wait: waitingByIssueId.get(issue.id) ?? null,
        waitsKnown: known,
        parked: isParked(issue.status),
      });
      owners.set(issue.id, owner);
      return planCard({
        issue,
        owner,
        workflow,
        userId,
        hasQuestion: questionByIssue.has(issue.id),
        hasPullRequest: (pullsByIssue as Plan["pullsByIssue"])[issue.id]?.some((p) => p.state === "open" || p.state === "draft") ?? false,
        isDecision: isDecision(issue, label),
        now,
        nobodyAfter,
      });
    });
    return { cards, owners };
  }, [issues.data, workflowOf, tasksByIssue, waitingByIssueId, known, isParked, userId, questionByIssue, pullsByIssue, label, now, nobodyAfter]);

  const parts: [PlanPart, boolean][] = [
    ["runs", down(runs)],
    ["waits", waitsFailed],
    ["workflows", down(workflows)],
    ["projects", down(projects)],
    ["questions", down(inbox)],
    ["pulls", down(pulls)],
  ];

  return {
    cards,
    owners,
    tasksByIssue,
    pullsByIssue,
    questionByIssue,
    projects: projects.data ?? EMPTY_PROJECTS,
    workflowOf,
    entryOf: (issue) => entryStep(workflowOf(issue), isParked),
    missing: on ? parts.filter(([, isDown]) => isDown).map(([part]) => part) : [],
    loading: on && ((isFirstPage(issues.data) && !issues.isError) || pending(issues) || pending(runs) || pending(workflows) || pending(projects) || pending(inbox) || waitsLoading),
    failed: down(issues),
    silentSince: issues.isError && issues.data !== undefined ? issues.dataUpdatedAt : null,
    retry: () => {
      for (const q of [issues, runs, workflows, projects, inbox, pulls]) if (q.isError) void q.refetch();
      if (waitsFailed) waits.retry();
    },
    now,
  };
}
