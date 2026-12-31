/**
 * The factory reads: the live map, the tasks of a step, the list of factories
 * and the verdicts of a task. A server that predates these endpoints answers
 * 404; every read then reports `supported: false` instead of failing, so the
 * app can draw the map from the issue lists it already has.
 *
 * A stand-in with the names and shapes of the server lot's folder, which
 * replaces it.
 */

import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { api, ApiError, parseWithFallback } from "../api";
import type { FactoryLive, FactorySummary, FactoryTaskPage, FactoryTaskState, IssueVerdict, WindowCounts } from "../types/factory";

export interface FactoryTaskFilters {
  statusKey?: string;
  state?: FactoryTaskState;
  projectId?: string | null;
  /** Part of a title or an identifier. */
  q?: string;
  limit?: number;
}

export interface FactoryLiveParams {
  projectId?: string | null;
  days?: number;
  perStep?: number;
}

export const factoryKeys = {
  all: (wsId: string) => ["factory", wsId] as const,
  live: (wsId: string, workflowId: string, params: FactoryLiveParams) =>
    [...factoryKeys.all(wsId), "live", workflowId, params] as const,
  tasks: (wsId: string, workflowId: string, filters: FactoryTaskFilters) =>
    [...factoryKeys.all(wsId), "tasks", workflowId, filters] as const,
  summaries: (wsId: string) => [...factoryKeys.all(wsId), "summaries"] as const,
  verdicts: (wsId: string, issueId: string) => [...factoryKeys.all(wsId), "verdicts", issueId] as const,
  counts: (wsId: string) => [...factoryKeys.all(wsId), "window-counts"] as const,
};

const STATE = z.enum(["failed", "waits", "working", "queued", "idle"]).catch("idle");
const BY_STATE = z
  .object({ failed: z.number().catch(0), waits: z.number().catch(0), working: z.number().catch(0), queued: z.number().catch(0), idle: z.number().catch(0) })
  .partial()
  .transform((v) => ({ failed: 0, waits: 0, working: 0, queued: 0, idle: 0, ...v }));

const TaskSchema = z
  .object({
    id: z.string(),
    identifier: z.string().default(""),
    title: z.string().default(""),
    project_id: z.string().nullable().default(null),
    status_key: z.string().default(""),
    lane_key: z.string().nullable().optional(),
    state: STATE,
    assignee_type: z.enum(["agent", "squad", "member"]).nullable().optional().catch(null),
    assignee_id: z.string().nullable().optional(),
    running_agent_id: z.string().nullable().optional(),
    entered_at: z.string().default(""),
    returns: z.number().default(0),
  })
  .loose();

const StepLiveSchema = z
  .object({
    status_key: z.string(),
    total: z.number().default(0),
    by_state: BY_STATE.default({ failed: 0, waits: 0, working: 0, queued: 0, idle: 0 }),
    median_seconds: z.number().nullable().default(null),
    passages: z.number().default(0),
    returns: z.number().default(0),
    agent_ids: z.array(z.string()).default([]),
    tasks: z.array(TaskSchema).default([]),
  })
  .loose();

const LiveSchema = z
  .object({
    workflow_id: z.string(),
    steps: z.array(StepLiveSchema).default([]),
    lost: z.number().default(0),
    days: z.number().default(30),
    generated_at: z.string().default(""),
  })
  .loose();

const TaskPageSchema = z
  .object({ tasks: z.array(TaskSchema).default([]), total: z.number().default(0), next_cursor: z.string().nullable().default(null) })
  .loose();

const SummarySchema = z
  .object({
    workflow_id: z.string(),
    steps: z.array(z.object({ status_key: z.string(), total: z.number().default(0), by_state: BY_STATE }).loose()).default([]),
    open: z.number().default(0),
    waits: z.number().default(0),
    failed: z.number().default(0),
    working: z.number().default(0),
  })
  .loose();
const SummariesSchema = z.object({ workflows: z.array(SummarySchema).default([]) }).loose();

const VerdictSchema = z
  .object({
    id: z.string(),
    issue_id: z.string().default(""),
    criterion: z.string().default(""),
    position: z.number().default(0),
    result: z.enum(["pass", "fail", "unknown"]).catch("unknown"),
    note: z.string().default(""),
    status_key: z.string().default(""),
    author_type: z.enum(["agent", "member"]).catch("agent"),
    author_id: z.string().default(""),
    failures: z.number().default(0),
    updated_at: z.string().default(""),
  })
  .loose();
const VerdictsSchema = z.object({ verdicts: z.array(VerdictSchema).default([]) }).loose();

/** A 404 means the server predates the endpoint, not that anything broke. */
export async function orUnsupported<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 405)) return null;
    throw error;
  }
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface Supported {
  supported: boolean;
}

export function factoryLiveOptions(wsId: string, workflowId: string, params: FactoryLiveParams = {}) {
  return queryOptions({
    queryKey: factoryKeys.live(wsId, workflowId, params),
    queryFn: async ({ signal }): Promise<FactoryLive & Supported> => {
      const empty: FactoryLive = { workflow_id: workflowId, steps: [], lost: 0, days: params.days ?? 30, generated_at: "" };
      const raw = await orUnsupported(() =>
        api.request(
          `/api/issue-workflows/${encodeURIComponent(workflowId)}/live${query({ project_id: params.projectId ?? undefined, days: params.days, per_step: params.perStep })}`,
          { signal },
        ),
      );
      if (raw === null) return { ...empty, supported: false };
      return { ...parseWithFallback(raw, LiveSchema, empty, { endpoint: "GET /api/issue-workflows/{id}/live" }), supported: true };
    },
    enabled: Boolean(wsId && workflowId),
    staleTime: 15_000,
    // Events refresh it; this only covers a missed one while the page is shown.
    refetchInterval: (q) => (q.state.data?.supported === false ? false : 60_000),
  });
}

export function factoryTasksInfiniteOptions(wsId: string, workflowId: string, filters: FactoryTaskFilters = {}) {
  return infiniteQueryOptions({
    queryKey: factoryKeys.tasks(wsId, workflowId, filters),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }): Promise<FactoryTaskPage & Supported> => {
      const empty: FactoryTaskPage = { tasks: [], total: 0, next_cursor: null };
      const raw = await orUnsupported(() =>
        api.request(
          `/api/issue-workflows/${encodeURIComponent(workflowId)}/tasks${query({
            status_key: filters.statusKey,
            state: filters.state,
            project_id: filters.projectId ?? undefined,
            q: filters.q,
            limit: filters.limit ?? 50,
            cursor: pageParam ?? undefined,
          })}`,
          { signal },
        ),
      );
      if (raw === null) return { ...empty, supported: false };
      return { ...parseWithFallback(raw, TaskPageSchema, empty, { endpoint: "GET /api/issue-workflows/{id}/tasks" }), supported: true };
    },
    getNextPageParam: (last) => last.next_cursor,
    enabled: Boolean(wsId && workflowId),
    staleTime: 15_000,
  });
}

export function factorySummariesOptions(wsId: string) {
  return queryOptions({
    queryKey: factoryKeys.summaries(wsId),
    queryFn: async ({ signal }): Promise<{ workflows: FactorySummary[] } & Supported> => {
      const raw = await orUnsupported(() => api.request("/api/issue-workflows/live", { signal }));
      if (raw === null) return { supported: false, workflows: [] };
      const parsed = parseWithFallback(raw, SummariesSchema, { workflows: [] as FactorySummary[] }, { endpoint: "GET /api/issue-workflows/live" });
      return { supported: true, workflows: parsed.workflows };
    },
    enabled: Boolean(wsId),
    staleTime: 30_000,
  });
}

export function issueVerdictsOptions(wsId: string, issueId: string) {
  return queryOptions({
    queryKey: factoryKeys.verdicts(wsId, issueId),
    queryFn: async ({ signal }): Promise<{ verdicts: IssueVerdict[] } & Supported> => {
      const raw = await orUnsupported(() => api.request(`/api/issues/${encodeURIComponent(issueId)}/verdicts`, { signal }));
      if (raw === null) return { supported: false, verdicts: [] };
      const parsed = parseWithFallback(raw, VerdictsSchema, { verdicts: [] as IssueVerdict[] }, { endpoint: "GET /api/issues/{id}/verdicts" });
      return { supported: true, verdicts: parsed.verdicts };
    },
    enabled: Boolean(wsId && issueId),
    staleTime: 30_000,
  });
}

const CountsSchema = z
  .object({ waiting: z.number().default(0), to_review: z.number().default(0), open_tasks: z.number().default(0), working: z.number().default(0) })
  .loose();

export function windowCountsOptions(wsId: string) {
  return queryOptions({
    queryKey: factoryKeys.counts(wsId),
    queryFn: async ({ signal }): Promise<WindowCounts & Supported> => {
      const empty: WindowCounts = { waiting: 0, to_review: 0, open_tasks: 0, working: 0 };
      const raw = await orUnsupported(() => api.request("/api/window/counts", { signal }));
      if (raw === null) return { ...empty, supported: false };
      return { ...parseWithFallback(raw, CountsSchema, empty, { endpoint: "GET /api/window/counts" }), supported: true };
    },
    enabled: Boolean(wsId),
  });
}
