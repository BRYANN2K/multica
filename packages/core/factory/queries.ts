import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../api";
import { ApiError } from "../api/errors";
import type { FactoryLiveParams, FactoryTaskFilters } from "./types";

/**
 * Server state of the factory. Every result carries `supported`: false against
 * a server without the endpoint, with empty values. Realtime refreshes these
 * keys (see ./realtime), so they do not poll.
 */
export const factoryKeys = {
  all: (wsId: string) => ["factory", wsId] as const,
  lives: (wsId: string) => [...factoryKeys.all(wsId), "live"] as const,
  live: (wsId: string, workflowId: string, params: FactoryLiveParams = {}) =>
    [
      ...factoryKeys.lives(wsId),
      workflowId,
      params.projectId ?? null,
      params.days ?? null,
      params.perStep ?? null,
    ] as const,
  taskLists: (wsId: string) => [...factoryKeys.all(wsId), "tasks"] as const,
  tasks: (wsId: string, workflowId: string, filters: FactoryTaskFilters = {}) =>
    [
      ...factoryKeys.taskLists(wsId),
      workflowId,
      {
        statusKey: filters.statusKey ?? null,
        state: filters.state ?? null,
        projectId: filters.projectId ?? null,
        agentId: filters.agentId ?? null,
        laneKey: filters.laneKey ?? null,
        q: filters.q ?? null,
        limit: filters.limit ?? null,
      },
    ] as const,
  pipelines: (wsId: string) => [...factoryKeys.all(wsId), "pipeline"] as const,
  pipeline: (wsId: string, projectId: string) => [...factoryKeys.pipelines(wsId), projectId] as const,
  summaries: (wsId: string) => [...factoryKeys.all(wsId), "summaries"] as const,
  modelSettingLists: (wsId: string) => [...factoryKeys.all(wsId), "model-settings"] as const,
  modelSettings: (wsId: string, issueId: string) => [...factoryKeys.modelSettingLists(wsId), issueId] as const,
  verdictLists: (wsId: string) => [...factoryKeys.all(wsId), "verdicts"] as const,
  verdicts: (wsId: string, issueId: string) => [...factoryKeys.verdictLists(wsId), issueId] as const,
  counts: (wsId: string) => [...factoryKeys.all(wsId), "window-counts"] as const,
  cardFactLists: (wsId: string) => [...factoryKeys.all(wsId), "card-facts"] as const,
  cardFacts: (wsId: string, issueIds: readonly string[]) =>
    [...factoryKeys.cardFactLists(wsId), issueIds] as const,
};

/** A refused request is not retried: asking again cannot change the answer. */
export function retryServerErrors(failures: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false;
  return failures < 2;
}

const STALE = 30_000;

export function factoryLiveOptions(wsId: string, workflowId: string, params: FactoryLiveParams = {}) {
  return queryOptions({
    queryKey: factoryKeys.live(wsId, workflowId, params),
    queryFn: ({ signal }) => api.getFactoryLive(wsId, workflowId, params, signal),
    enabled: !!workflowId,
    staleTime: STALE,
    retry: retryServerErrors,
  });
}

export function factoryTasksInfiniteOptions(wsId: string, workflowId: string, filters: FactoryTaskFilters = {}) {
  return infiniteQueryOptions({
    queryKey: factoryKeys.tasks(wsId, workflowId, filters),
    queryFn: ({ pageParam, signal }) => api.listFactoryTasks(wsId, workflowId, filters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: !!workflowId,
    staleTime: STALE,
    retry: retryServerErrors,
  });
}

export function projectPipelineOptions(wsId: string, projectId: string) {
  return queryOptions({
    queryKey: factoryKeys.pipeline(wsId, projectId),
    queryFn: ({ signal }) => api.getProjectPipeline(wsId, projectId, signal),
    enabled: !!projectId,
    staleTime: STALE,
    retry: retryServerErrors,
  });
}

export function factorySummariesOptions(wsId: string) {
  return queryOptions({
    queryKey: factoryKeys.summaries(wsId),
    queryFn: ({ signal }) => api.getFactorySummaries(wsId, signal),
    staleTime: STALE,
    retry: retryServerErrors,
  });
}

export function issueVerdictsOptions(wsId: string, issueId: string) {
  return queryOptions({
    queryKey: factoryKeys.verdicts(wsId, issueId),
    queryFn: ({ signal }) => api.getIssueVerdicts(wsId, issueId, signal),
    enabled: !!issueId,
    staleTime: STALE,
    retry: retryServerErrors,
  });
}

export function windowCountsOptions(wsId: string) {
  return queryOptions({
    queryKey: factoryKeys.counts(wsId),
    queryFn: ({ signal }) => api.getWindowCounts(wsId, signal),
    staleTime: STALE,
    retry: retryServerErrors,
  });
}
