"use client";

import { useEffect, useMemo } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { factoryTasksInfiniteOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueKeys } from "@multica/core/issues/queries";
import type { FactoryTask, FactoryTaskState, FactoryWorkflow, Project } from "@multica/core/types";
import { byUrgency, runsByIssue, stateOf, toTask } from "./live";
import { projectsOf } from "./use-factory";

export interface StepFilters {
  q?: string;
  state?: FactoryTaskState;
  agentId?: string;
  projectId?: string;
  laneKey?: string;
}

export const matches = (task: FactoryTask, f: StepFilters, defaultLane: string | null) =>
  (!f.state || task.state === f.state) &&
  (!f.agentId || task.running_agent_id === f.agentId || (task.assignee_type === "agent" && task.assignee_id === f.agentId)) &&
  (!f.projectId || task.project_id === f.projectId) &&
  (!f.laneKey || (task.lane_key ?? defaultLane) === f.laneKey);

/**
 * The tasks of one step, page by page. An older server has no such list: the
 * issue list by status stands in, filtered here.
 */
export function useStepTasks(
  workflow: Pick<FactoryWorkflow, "id" | "is_default" | "steps">,
  stepKey: string,
  filters: StepFilters,
  projects: readonly Project[],
  defaultLane: string | null,
) {
  const wsId = useWorkspaceId();
  const server = useInfiniteQuery(
    factoryTasksInfiniteOptions(wsId, workflow.id, {
      statusKey: stepKey,
      state: filters.state,
      projectId: filters.projectId,
      agentId: filters.agentId,
      laneKey: filters.laneKey,
      q: filters.q,
    }),
  );
  const old = server.data?.pages[0]?.supported === false;
  const scope = filters.projectId
    ? { project_id: filters.projectId }
    : { project_ids: projectsOf(workflow, projects).map((p) => p.id), include_no_project: workflow.is_default };
  const nobody = !filters.projectId && "project_ids" in scope && scope.project_ids?.length === 0 && !scope.include_no_project;
  const fallback = useInfiniteQuery({
    queryKey: [...issueKeys.all(wsId), "factory-step", stepKey, scope, filters.q ?? ""],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (nobody) return { issues: [], total: 0, offset: 0 };
      const res = await api.listIssues({ status: stepKey, limit: 50, offset: pageParam, q: filters.q, ...scope });
      return { issues: res.issues, total: res.total, offset: pageParam };
    },
    getNextPageParam: (last) => (last.offset + last.issues.length < last.total && last.issues.length > 0 ? last.offset + last.issues.length : undefined),
    enabled: old,
  });
  const runs = useQuery({ ...agentTaskSnapshotOptions(wsId), enabled: old });
  const step = workflow.steps.find((s) => s.status_key === stepKey);

  const tasks = useMemo(() => {
    const raw = old
      ? (() => {
          const byIssue = runsByIssue(runs.data ?? []);
          return (fallback.data?.pages ?? [])
            .flatMap((p) => p.issues)
            .map((issue) => toTask(issue, stateOf(issue, step, byIssue.get(issue.id), new Set()), byIssue.get(issue.id)?.running ?? null))
            .sort(byUrgency);
        })()
      : (server.data?.pages ?? []).flatMap((p) => p.tasks);
    // The server's list is already filtered, by rules this side cannot redo
    // (a queued run counts for its agent).
    return old ? raw.filter((task) => matches(task, filters, defaultLane)) : raw;
  }, [old, runs.data, fallback.data, server.data, step, filters, defaultLane]);

  const source = old ? fallback : server;
  // The issue list does not filter by agent or lane: read on while few tasks
  // match, within a bound, so the list is not empty only because of paging.
  const local = old && !!(filters.agentId || filters.laneKey);
  const pages = source.data?.pages.length ?? 0;
  const more = local && tasks.length < 20 && pages < 10 && !!source.hasNextPage && !source.isFetchingNextPage && !source.isError;
  const fetchNext = source.fetchNextPage;
  useEffect(() => {
    if (more) void fetchNext();
  }, [more, fetchNext, pages]);
  return {
    tasks,
    total: old ? fallback.data?.pages[0]?.total : server.data?.pages[0]?.total,
    isLoading: server.isLoading || (old && fallback.isLoading),
    isError: source.isError,
    hasNextPage: !!source.hasNextPage,
    isFetchingNextPage: source.isFetchingNextPage,
    fetchNextPage: () => void source.fetchNextPage(),
    refetch: () => void source.refetch(),
  };
}
