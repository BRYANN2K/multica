"use client";

import { useMemo } from "react";
import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { defaultWorkflow, issueWorkflowListOptions, resolveProjectWorkflow } from "@multica/core/issue-workflows/queries";
import { listAllIssues } from "@multica/core/issues/list-all";
import { projectListOptions } from "@multica/core/projects";
import { usePlanStore } from "@multica/core/projects/plan-store";
import {
  lastWeeks,
  scoreCards,
  scoreModels,
  scorePeriod,
  type CardHistory,
  type CardScore,
  type ModelScore,
  type Period,
  type ScoredTask,
} from "@multica/core/projects/scoreboard";
import type { Issue, TimelineEntry } from "@multica/core/types";

/** Cards read at the same time: the server also has agents to serve. */
const AT_ONCE = 6;
const FRESH_MS = 5 * 60_000;
const KEPT_MS = 30 * 60_000;

/** `work` on each item, a few at a time. */
async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length) {
        const at = next++;
        results[at] = await work(items[at]!);
      }
    }),
  );
  return results;
}

type History = { issue: Issue; timeline: TimelineEntry[]; tasks: ScoredTask[] };

/** A card that did not change is not read again. */
const historyOptions = (wsId: string, issue: Issue) =>
  queryOptions({
    queryKey: ["results", wsId, "card", issue.id, issue.updated_at, issue.last_activity_at] as const,
    queryFn: async (): Promise<Omit<History, "issue">> => {
      const [timeline, tasks] = await Promise.all([api.listTimeline(issue.id), api.listTasksByIssue(issue.id)]);
      return { timeline, tasks };
    },
    staleTime: Infinity,
    gcTime: KEPT_MS,
  });

const readHistories = (qc: QueryClient, wsId: string, weeks: number) =>
  queryOptions({
    queryKey: ["results", wsId, weeks] as const,
    queryFn: async () => {
      const now = Date.now();
      const since = lastWeeks(now, weeks).at(-1)!.from;
      const issues = (await listAllIssues()).filter((i) => Date.parse(i.last_activity_at ?? i.updated_at) >= since);
      const cards = await each(issues, async (issue): Promise<History> => ({ issue, ...(await qc.fetchQuery(historyOptions(wsId, issue))) }));
      return { now, cards };
    },
    enabled: wsId !== "",
    staleTime: FRESH_MS,
    gcTime: KEPT_MS,
  });

/** The model that wrote the most in a run. */
const modelOptions = (wsId: string, runId: string) =>
  queryOptions({
    queryKey: ["results", wsId, "model", runId] as const,
    queryFn: async () => {
      const usage = await api.getTaskUsage(runId);
      return usage.toSorted((a, b) => b.output_tokens - a.output_tokens)[0]?.model ?? "";
    },
    staleTime: Infinity,
    gcTime: KEPT_MS,
  });

const NO_CARDS: CardHistory[] = [];
const NO_MODELS: ReadonlyMap<string, string> = new Map();

export interface Scoreboard {
  whole: Period;
  /** Newest first, only those with something in them. */
  weeks: Period[];
  models: ModelScore[];
  /** Null while the models are being read. */
  modelsReady: boolean;
  cards: ReadonlyMap<string, Issue>;
  histories: readonly CardHistory[];
  scores: readonly CardScore[];
}

export function useScoreboard(wsId: string) {
  const qc = useQueryClient();
  const settings = usePlanStore((s) => s.settings);
  const { isParked, categoryOf } = useIssueStatuses(wsId);
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery(projectListOptions(wsId));
  const histories = useQuery(readHistories(qc, wsId, settings.resultWeeks));

  const cards = useMemo((): CardHistory[] => {
    if (!histories.data || !workflows.data || !projects.data) return NO_CARDS;
    const projectOf = new Map(projects.data.map((p) => [p.id, p]));
    return histories.data.cards.map((card) => ({
      ...card,
      workflow: card.issue.project_id
        ? resolveProjectWorkflow(workflows.data, projectOf.get(card.issue.project_id))
        : defaultWorkflow(workflows.data),
    }));
  }, [histories.data, workflows.data, projects.data]);
  const scores = useMemo(
    () =>
      scoreCards(cards, {
        words: settings.verdictTable,
        isParked,
        isDone: (status) => categoryOf(status) === "done",
        nightFrom: settings.nightFrom,
        nightTo: settings.nightTo,
        now: histories.data?.now ?? 0,
      }),
    [cards, histories.data?.now, settings, isParked, categoryOf],
  );

  const runIds = useMemo(() => scores.flatMap(({ firstCheck }) => firstCheck?.runId ?? []).toSorted(), [scores]);
  const models = useQuery({
    queryKey: ["results", wsId, "models", runIds],
    queryFn: async () => new Map(await each(runIds, async (id) => [id, await qc.fetchQuery(modelOptions(wsId, id))] as const)),
    enabled: runIds.length > 0,
    staleTime: Infinity,
  });

  const board = useMemo((): Scoreboard | null => {
    if (!histories.data) return null;
    const weeks = lastWeeks(histories.data.now, settings.resultWeeks);
    const nobodyAfter = settings.nobodyAfterMinutes * 60_000;
    const from = weeks.at(-1)!.from;
    const periods = weeks.map((week) => scorePeriod(scores, week.from, week.to, nobodyAfter));
    return {
      whole: scorePeriod(scores, from, weeks[0]!.to, nobodyAfter),
      weeks: periods.filter(
        ({ checked, delivery, time }) => checked.value + delivery.cards.length + Object.values(time).reduce((sum, { value }) => sum + value, 0) > 0,
      ),
      models: scoreModels(scores, models.data ?? NO_MODELS, from, settings.modelChecks),
      modelsReady: runIds.length === 0 || !models.isPending,
      cards: new Map(histories.data.cards.map(({ issue }) => [issue.id, issue])),
      histories: cards,
      scores,
    };
  }, [histories.data, cards, scores, models.data, models.isPending, runIds, settings]);

  const parts = [histories, workflows, projects];
  return {
    board: workflows.data && projects.data ? board : null,
    failed: parts.some((q) => q.isError && q.data === undefined),
    fetching: histories.isFetching,
    retry: () => {
      for (const q of parts) if (q.isError) void q.refetch();
    },
    refresh: () => void histories.refetch(),
  };
}
