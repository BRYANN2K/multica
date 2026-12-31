"use client";

import { useEffect, useMemo, useState } from "react";
import { queryOptions, skipToken, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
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
/** The most cards the server takes in one call. */
const PER_CALL = 200;
/** Fewer calls of many cards: the numbers above load over the same connections. */
const BATCHES_AT_ONCE = 3;
const FRESH_MS = 5 * 60_000;
const KEPT_MS = 30 * 60_000;

/** `work` on each item, a few at a time. */
async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>, atOnce = AT_ONCE): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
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

const DAY_MS = 24 * 60 * 60_000;

/** What is counted: how far back, and on which project. */
export interface ResultsRange {
  days: number;
  projectId?: string;
}

/** The calendar weeks that reach into the period, newest first, the oldest one cut at its start. */
function weeksSince(now: number, days: number) {
  const since = now - days * DAY_MS;
  return lastWeeks(now, Math.ceil(days / 7) + 1)
    .filter((week) => week.to > since)
    .map((week) => ({ from: Math.max(week.from, since), to: week.to }));
}

/** Whether the server reads many histories in one call. An older one does not. */
const batchOptions = (wsId: string) =>
  queryOptions({
    queryKey: ["results", wsId, "batch"] as const,
    queryFn: async () => {
      const answer = await api.listIssueHistories(wsId, []);
      return answer.supported && answer.issues !== null;
    },
    enabled: wsId !== "",
    staleTime: Infinity,
  });

/** All the histories in a few calls, and the model of each run with them. */
async function readInBatches(wsId: string, issues: readonly Issue[]) {
  const batches = Array.from({ length: Math.ceil(issues.length / PER_CALL) }, (_, i) =>
    issues.slice(i * PER_CALL, (i + 1) * PER_CALL),
  );
  const answers = await each(
    batches,
    async (batch) => {
      const answer = await api.listIssueHistories(wsId, batch.map((issue) => issue.id));
      if (!answer.issues) throw new Error("unreadable histories");
      return answer;
    },
    BATCHES_AT_ONCE,
  );
  const byId = new Map(answers.flatMap(({ issues }) => issues!.map((history) => [history.issue_id, history] as const)));
  return {
    // A card deleted since the list was read has no history: it is left out.
    cards: issues.flatMap((issue): History[] => {
      const history = byId.get(issue.id);
      return history ? [{ issue, timeline: history.timeline, tasks: history.runs }] : [];
    }),
    models: new Map(answers.flatMap(({ models }) => Object.entries(models))),
  };
}

/** How far a card by card reading is. */
export interface ReadProgress {
  read: number;
  total: number;
}

const progressKey = (wsId: string, { days, projectId }: ResultsRange) => ["results", wsId, "progress", days, projectId ?? null] as const;

/** Card by card, two requests each: all an older server offers. */
async function readOneByOne(qc: QueryClient, wsId: string, range: ResultsRange, issues: readonly Issue[]) {
  let read = 0;
  const tell = () => qc.setQueryData<ReadProgress>(progressKey(wsId, range), { read, total: issues.length });
  tell();
  const cards = await each(issues, async (issue): Promise<History> => {
    const history = await qc.fetchQuery(historyOptions(wsId, issue));
    read++;
    tell();
    return { issue, ...history };
  });
  return { cards, models: null };
}

const readHistories = (qc: QueryClient, wsId: string, range: ResultsRange, batch: boolean) =>
  queryOptions({
    queryKey: ["results", wsId, range.days, range.projectId ?? null] as const,
    queryFn: async () => {
      const now = Date.now();
      const since = now - range.days * DAY_MS;
      const issues = (await listAllIssues()).filter(
        (i) => Date.parse(i.last_activity_at ?? i.updated_at) >= since && (!range.projectId || i.project_id === range.projectId),
      );
      return { now, ...(await (batch ? readInBatches(wsId, issues) : readOneByOne(qc, wsId, range, issues))) };
    },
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

/** `seen` once the element has been on screen. */
function useSeen() {
  const [element, setElement] = useState<Element | null>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!element || seen) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, seen]);
  return { ref: setElement, seen };
}

export function useScoreboard(wsId: string, { days, projectId }: ResultsRange) {
  const qc = useQueryClient();
  const settings = usePlanStore((s) => s.settings);
  const { isParked, categoryOf } = useIssueStatuses(wsId);
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery(projectListOptions(wsId));
  const batch = useQuery(batchOptions(wsId));
  const { ref, seen } = useSeen();
  // Card by card is only worth its requests once somebody looks.
  const histories = useQuery({
    ...readHistories(qc, wsId, { days, projectId }, batch.data === true),
    enabled: wsId !== "" && (batch.data === true || (batch.data === false && seen)),
  });
  const { data: progress } = useQuery<ReadProgress>({ queryKey: progressKey(wsId, { days, projectId }), queryFn: skipToken });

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
  // A batch reading brought the models; an older server is asked run by run.
  const oneByOne = histories.data?.models === null;
  const asked = useQuery({
    queryKey: ["results", wsId, "models", runIds],
    queryFn: async () => new Map(await each(runIds, async (id) => [id, await qc.fetchQuery(modelOptions(wsId, id))] as const)),
    enabled: oneByOne && runIds.length > 0,
    staleTime: Infinity,
  });
  const models = histories.data?.models ?? asked.data;
  const modelsReady = !oneByOne || runIds.length === 0 || !asked.isPending;

  const board = useMemo((): Scoreboard | null => {
    if (!histories.data) return null;
    const weeks = weeksSince(histories.data.now, days);
    const nobodyAfter = settings.nobodyAfterMinutes * 60_000;
    const from = weeks.at(-1)!.from;
    const periods = weeks.map((week) => scorePeriod(scores, week.from, week.to, nobodyAfter));
    return {
      whole: scorePeriod(scores, from, weeks[0]!.to, nobodyAfter),
      weeks: periods.filter(
        ({ checked, delivery, time }) => checked.value + delivery.cards.length + Object.values(time).reduce((sum, { value }) => sum + value, 0) > 0,
      ),
      models: scoreModels(scores, models ?? NO_MODELS, from, settings.modelChecks),
      modelsReady,
      cards: new Map(histories.data.cards.map(({ issue }) => [issue.id, issue])),
      histories: cards,
      scores,
    };
  }, [histories.data, cards, scores, models, modelsReady, settings, days]);

  const parts = [batch, histories, workflows, projects];
  return {
    ref,
    progress: histories.data ? undefined : progress,
    board: workflows.data && projects.data ? board : null,
    failed: parts.some((q) => q.isError && q.data === undefined),
    fetching: histories.isFetching || batch.data === undefined,
    retry: () => {
      for (const q of parts) if (q.isError) void q.refetch();
    },
    refresh: () => void histories.refetch(),
  };
}
