"use client";

/** What the pipeline page reads: the project's open tasks, filtered and placed on its studios. */

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useShallow } from "zustand/react/shallow";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { issueCardFactsOptions, type IssueCardFacts } from "@multica/core/factory/card-facts";
import { taskHolder, type TaskHolder } from "@multica/core/factory/task-steps";
import {
  byAdvance,
  hereMarks,
  lineageByColumn,
  linkedFrom,
  otherMarks,
  taskWorkflow,
  trackColumns,
  trackPlace,
  type Mark,
  type TrackColumn,
  type TrackPlace,
} from "@multica/core/factory/tracks";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueStatusCategory } from "@multica/core/issues";
import { todayDateOnly } from "@multica/core/issues/date";
import { listAllIssues } from "@multica/core/issues/list-all";
import { issueKeys } from "@multica/core/issues/queries";
import { issueDateFilterRange } from "@multica/core/issues/stores/date-filter";
import { useViewStore } from "@multica/core/issues/stores/view-store-context";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import type { FactoryWorkflow, Issue, Project } from "@multica/core/types";
import { useDebouncedValue } from "../../common/use-debounced-value";
import { filterIssues } from "../../issues/utils/filter";
import type { IssueSurfaceController } from "../../issues/surface/use-issue-surface-controller";
import { openIssuesOptions } from "../../projects/components/plan/use-plan";

const NO_ISSUES: Issue[] = [];
const NO_WORKFLOWS: FactoryWorkflow[] = [];
const OPEN = ["unstarted", "started"] as const;
/** As many ids as one read of the list takes. */
const CHUNK = 100;

export interface PipelineTask {
  issue: Issue;
  number: number;
  place: TrackPlace;
}

export interface Pipeline {
  columns: TrackColumn[];
  /** The tasks that pass the filters, the most advanced first. */
  tasks: PipelineTask[];
  /** Open tasks of the project, filtered or not. */
  total: number;
  /** Every open task, for the links between them. */
  open: ReadonlyMap<string, Issue>;
  workflows: readonly FactoryWorkflow[];
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

export function usePipeline(project: Project, controller: IssueSurfaceController, search: string): Pipeline {
  const wsId = useWorkspaceId();
  const open = useQuery(openIssuesOptions(wsId));
  const workflowList = useQuery(issueWorkflowListOptions(wsId));
  const workflows = (workflowList.data as FactoryWorkflow[] | undefined) ?? NO_WORKFLOWS;
  const statusFilters = useViewStore(useShallow((s) => s.statusFilters));
  const dateFilter = useViewStore((s) => s.dateFilter);
  // Cleared, the search is off at once: the debounced value keeps the last one.
  const settled = useDebouncedValue(search.trim(), 250, !!search.trim());
  const q = search.trim() ? settled : "";
  const range = dateFilter ? issueDateFilterRange(dateFilter, todayDateOnly()) : null;
  // Words and dates are matched by the server, as on the project's list.
  const asked = !!q || !!range;
  const matches = useQuery({
    queryKey: [...issueKeys.tableAll(wsId), "pipeline-match", project.id, q, range],
    queryFn: async () => {
      const found = await listAllIssues({
        project_id: project.id,
        status_categories: [...OPEN],
        ...(q ? { q } : {}),
        ...(range ? { date_field: range.field, date_start: range.start, date_end: range.end } : {}),
      });
      return found.map((issue) => issue.id);
    },
    enabled: asked,
    placeholderData: keepPreviousData,
  });

  const all = open.data ?? NO_ISSUES;
  const mine = useMemo(() => all.filter((issue) => issue.project_id === project.id), [all, project.id]);
  const byId = useMemo(() => new Map(all.map((issue) => [issue.id, issue])), [all]);
  // From every open task, so that a column does not come and go with a filter.
  const columns = useMemo(() => trackColumns(workflows, project, mine), [workflows, project, mine]);

  const filtered = useMemo(() => {
    // The project is the page: what a saved filter says of projects adds nothing.
    const kept = filterIssues(mine, { ...controller.activeFilters, projectFilters: [], includeNoProject: false, statusFilters });
    if (!asked) return kept;
    const ids = new Set(matches.data);
    return kept.filter((issue) => ids.has(issue.id));
  }, [mine, controller.activeFilters, statusFilters, asked, matches.data]);

  const tasks = useMemo(
    () =>
      filtered
        .map((issue) => ({
          issue,
          number: issue.number,
          place: trackPlace(columns, taskWorkflow(workflows, project, issue), issue.status),
        }))
        .sort(byAdvance(columns)),
    [filtered, columns, workflows, project],
  );

  const dependency = !!controller.activeFilters.agentRunningFilter && !controller.activeFilters.runningIssueIds;
  return {
    columns,
    tasks,
    total: mine.length,
    open: byId,
    workflows,
    loading: open.isPending || workflowList.isPending || (asked && matches.isPending) || dependency,
    failed: (open.isError && !open.data) || (workflowList.isError && !workflowList.data) || (asked && matches.isError),
    retry: () => {
      void open.refetch();
      void workflowList.refetch();
      if (asked) void matches.refetch();
    },
  };
}

export interface TaskFacts {
  holder: TaskHolder | null;
  waiting: boolean;
  held: boolean;
  failed: boolean;
  blocked: boolean;
}

/** Who has each task on screen, and what stops it. */
export function useTaskFacts(wsId: string, tasks: readonly PipelineTask[]) {
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const ids = useMemo(() => tasks.map((task) => task.issue.id), [tasks]);
  const facts = useQuery(issueCardFactsOptions(wsId, ids)).data?.byId;
  const of = (issue: Issue): TaskFacts => {
    const read: IssueCardFacts | undefined = facts?.get(issue.id);
    const state = read?.run?.state;
    const { holder, waiting } = taskHolder({
      state,
      assigneeType: issue.assignee_type,
      assigneeId: issue.assignee_id,
      runningAgentId: state === "working" ? read?.run?.agent_id : null,
      holdPersonId: read?.hold?.person_id,
      me,
    });
    return {
      holder,
      waiting,
      held: !!read?.hold,
      failed: state === "failed",
      blocked: (issue.blocked_by ?? []).some((b) => !b.closed),
    };
  };
  return { of, facts };
}

const isDone = (issue: Issue, categoryOf: (status: string) => string) =>
  ["done", "closed"].includes(issueStatusCategory(issue) ?? categoryOf(issue.status));

/**
 * The studios each task on screen went through, from the links the data holds:
 * the task it was continued from, else its parent, up the chain. Finished ones
 * are read by id, only for the tasks in view.
 */
export function useLinks(
  wsId: string,
  pipeline: Pick<Pipeline, "open" | "columns" | "workflows">,
  project: Project,
  tasks: readonly PipelineTask[],
  facts: ReadonlyMap<string, IssueCardFacts> | undefined,
) {
  const { categoryOf } = useIssueStatuses(wsId);
  const { open, columns, workflows } = pipeline;
  const sources = new Map([...(facts ?? [])].flatMap(([id, f]) => (f.source_issue_id ? [[id, f.source_issue_id] as const] : [])));
  // The first task of each chain that is not among the open ones.
  const missing = new Set<string>();
  for (const { issue, place } of tasks) {
    if (place.column === 0) continue;
    const seen = new Set<string>([issue.id]);
    for (let next = linkedFrom(issue, sources); next && !seen.has(next); ) {
      seen.add(next);
      const task = open.get(next);
      if (!task) {
        missing.add(next);
        break;
      }
      next = linkedFrom(task, sources);
    }
  }
  const seeds = [...missing].sort();
  const hops = columns.length;
  const closed = useQuery({
    queryKey: [...issueKeys.tableAll(wsId), "pipeline-links", seeds],
    queryFn: async ({ signal }) => {
      const found: Issue[] = [];
      const from: [string, string][] = [];
      const seen = new Set<string>();
      let wanted = seeds;
      for (let hop = 0; hop < hops && wanted.length > 0; hop++) {
        const next = new Set<string>();
        for (let i = 0; i < wanted.length; i += CHUNK) {
          const ids = wanted.slice(i, i + CHUNK);
          const [page, said] = await Promise.all([api.listIssues({ ids, limit: CHUNK }), api.getIssueCardFacts(wsId, ids, signal)]);
          for (const fact of said.facts) if (fact.source_issue_id) from.push([fact.issue_id, fact.source_issue_id]);
          found.push(...page.issues);
        }
        for (const id of wanted) seen.add(id);
        const known = new Map(from);
        for (const task of found) {
          const up = linkedFrom(task, known);
          if (up && !seen.has(up) && !open.has(up)) next.add(up);
        }
        wanted = [...next];
      }
      return { found, from };
    },
    enabled: seeds.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    structuralSharing: false,
  }).data;

  const known = useMemo(() => {
    const map = new Map(open);
    for (const task of closed?.found ?? []) if (!map.has(task.id)) map.set(task.id, task);
    return map;
  }, [open, closed]);
  const links = new Map([...(closed?.from ?? []), ...sources]);
  const columnOf = (task: Issue) => {
    const workflow = taskWorkflow(workflows, project, task);
    return columns.findIndex((c) => c.studio && c.workflow?.id === workflow?.id);
  };

  /** The marks of one task in every column, empty where it has nothing to show. */
  return (task: PipelineTask, facts: TaskFacts): { marks: Mark[]; from: Issue | null }[] => {
    const { issue, place } = task;
    const chain = columns[place.column]?.studio;
    const lineage = chain ? lineageByColumn(issue, place.column, known, links, columnOf) : null;
    return columns.map((column, i) => {
      if (i === place.column) {
        return {
          marks: hereMarks(place.workflow, {
            status: issue.status,
            laneKey: issue.lane_key,
            blocked: facts.blocked,
            held: facts.held,
            failed: facts.failed,
            waiting: facts.waiting,
          }),
          from: null,
        };
      }
      // A task outside the studios has no road through them.
      if (!lineage || !column.studio) return { marks: [], from: null };
      const from = i < place.column ? (lineage.get(i) ?? null) : null;
      return {
        marks: otherMarks(
          column.workflow,
          i < place.column ? "before" : "after",
          issue.lane_key,
          from && { status: from.status, lane_key: from.lane_key, done: isDone(from, categoryOf) },
        ),
        from,
      };
    });
  };
}
