// How well the work goes, read from what the cards already hold: their changes
// of status, their runs and the tables of verdicts. Nothing here is guessed. A
// card that cannot be read with certainty is left out of the count.

import { readVerdictRows, type Verdict, type VerdictTableWords } from "../issues/criteria";
import { isDeletedComment } from "../issues/comment-deletion";
import type { AgentTask, Issue, IssueWorkflow, IssueWorkflowStep, TimelineEntry } from "../types";
import { workflowStep } from "./owner";
import { entryStep, stepAsk } from "./plan";

export type ScoredTask = Pick<AgentTask, "id" | "agent_id" | "created_at" | "started_at" | "completed_at" | "status">;

export interface CardHistory {
  issue: Pick<Issue, "id" | "identifier" | "title" | "status" | "blocked_by">;
  timeline: readonly TimelineEntry[];
  tasks: readonly ScoredTask[];
  workflow: IssueWorkflow | null;
}

/** Where the time of a card goes. Each minute is in one of them, first match wins. */
export const TIME_KINDS = ["agent", "paused", "waits", "night", "person", "nobody"] as const;
export type TimeKind = (typeof TIME_KINDS)[number];

export interface TimePart {
  kind: TimeKind;
  from: number;
  to: number;
}

export interface FirstCheck {
  at: number;
  /** Every criterion of the table holds. */
  held: boolean;
  /** The run that made what was checked, when one is known. */
  runId: string | null;
  runMs: number | null;
}

export interface CardScore {
  issueId: string;
  firstCheck: FirstCheck | null;
  /** Each table of verdicts, first and later ones. */
  checks: { at: number; total: number; notProven: number; notHeld: number }[];
  /** From the go to the end, for a card that is done. */
  delivery: { at: number; ms: number } | null;
  time: TimePart[];
}

export interface ScoreRules {
  words: VerdictTableWords;
  isParked: (status: string) => boolean;
  isDone: (status: string) => boolean;
  /** Hours of the night on this computer's clock. The same twice is no night. */
  nightFrom: number;
  nightTo: number;
  now: number;
}

const ms = (value: string | null | undefined) => (value ? Date.parse(value) : Number.NaN);
const detail = (entry: TimelineEntry, key: string): string => {
  const value = entry.details?.[key];
  return typeof value === "string" ? value : "";
};

interface Move {
  at: number;
  from: string;
  to: string;
}

const movesOf = (timeline: readonly TimelineEntry[]): Move[] =>
  timeline
    .filter((e) => e.type === "activity" && e.action === "status_changed")
    .map((e) => ({ at: ms(e.created_at), from: detail(e, "from"), to: detail(e, "to") }))
    .sort((a, b) => a.at - b.at);

const runs = (step: IssueWorkflowStep | undefined) => step?.handler.type === "agent" || step?.handler.type === "squad";

/**
 * The step a card enters once a person said yes: the agent's step that follows
 * the approval. Without an approval, the first one.
 */
export function goStep(workflow: IssueWorkflow | null, isParked: (status: string) => boolean): string | null {
  const steps = workflow?.steps ?? [];
  const approval = steps.findIndex((s) => stepAsk(workflow, s.status_key) === "approve");
  const next = steps.slice(approval + 1).find((s) => runs(s));
  return (approval === -1 ? entryStep(workflow, isParked) : next)?.status_key ?? null;
}

interface Table {
  at: number;
  agentId: string;
  verdicts: Verdict[];
}

function tablesOf(timeline: readonly TimelineEntry[], words: VerdictTableWords): Table[] {
  return timeline
    .filter((e) => e.type === "comment" && e.actor_type === "agent" && !isDeletedComment(e))
    .flatMap((e) => {
      const verdicts = readVerdictRows(e.content ?? "", words);
      return verdicts.length > 0 ? [{ at: ms(e.created_at), agentId: e.actor_id, verdicts }] : [];
    })
    .sort((a, b) => a.at - b.at);
}

/** Spans during which a card waited for another card, or for something it had asked to be woken by. */
function waitsOf(timeline: readonly TimelineEntry[], endOf: (issueId: string) => number | null, end: number): [number, number][] {
  const open = new Map<string, number>();
  const spans: [number, number][] = [];
  const close = (key: string, at: number) => {
    const from = open.get(key);
    if (from === undefined) return;
    spans.push([from, at]);
    open.delete(key);
  };
  for (const e of [...timeline].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const at = ms(e.created_at);
    const wakeup = (e.details?.wakeup as { id?: string } | undefined)?.id;
    if (e.action === "wakeup_created" && wakeup) open.set(wakeup, at);
    else if (wakeup && ["wakeup_triggered", "wakeup_deleted", "wakeup_disabled"].includes(e.action ?? "")) close(wakeup, at);
    else if (e.action === "blocker_added") open.set(detail(e, "blocker_id"), at);
    else if (e.action === "blocker_removed") close(detail(e, "blocker_id"), at);
  }
  for (const [key, from] of open) spans.push([from, Math.min(endOf(key) ?? end, end)]);
  return spans.filter(([from, to]) => to > from);
}

const inside = (spans: readonly (readonly [number, number])[], at: number) => spans.some(([from, to]) => from <= at && at < to);

function isNight(at: number, from: number, to: number): boolean {
  if (from === to) return false;
  const hour = new Date(at).getHours();
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Each full hour between two moments: the only times at which a night can start or end. */
function hoursBetween(from: number, to: number): number[] {
  const at = new Date(from);
  at.setMinutes(60, 0, 0);
  const hours: number[] = [];
  for (; at.getTime() < to; at.setTime(at.getTime() + 3_600_000)) hours.push(at.getTime());
  return hours;
}

export function scoreCard(card: CardHistory, rules: ScoreRules, endOf: (issueId: string) => number | null): CardScore {
  const { issue, timeline, tasks, workflow } = card;
  const { now, isDone, isParked } = rules;
  const moves = movesOf(timeline);
  const endedAt = isDone(issue.status) ? (moves.findLast((m) => isDone(m.to))?.at ?? null) : null;

  const tables = tablesOf(timeline, rules.words);
  const first = tables[0];
  // The checker's own run is not the one it checks.
  const built = first
    ? tasks
        .filter((t) => t.agent_id !== first.agentId && ms(t.started_at) < first.at && t.status === "completed")
        .reduce<ScoredTask | null>((a, b) => (a && ms(a.started_at) >= ms(b.started_at) ? a : b), null)
    : null;

  const go = goStep(workflow, isParked);
  const wentAt = go ? moves.find((m) => m.to === go)?.at : undefined;

  const spans = tasks
    .filter((t) => t.started_at)
    .map((t) => [ms(t.started_at), t.completed_at ? ms(t.completed_at) : t.status === "running" ? now : ms(t.started_at)] as const);
  const start = Math.min(...spans.map(([from]) => from));
  const end = endedAt ?? now;
  const time: TimePart[] = [];
  if (Number.isFinite(start) && end > start) {
    const waits = waitsOf(timeline, endOf, end);
    const cuts = [
      start,
      end,
      ...spans.flat(),
      ...waits.flat(),
      ...moves.map((m) => m.at),
      ...hoursBetween(start, end),
    ].filter((at) => at >= start && at <= end);
    const edges = [...new Set(cuts)].sort((a, b) => a - b);
    let move = -1;
    for (const [i, from] of edges.slice(0, -1).entries()) {
      while (moves[move + 1] && moves[move + 1]!.at <= from) move++;
      const status = moves[move]?.to ?? moves[0]?.from ?? issue.status;
      const kind: TimeKind = inside(spans, from)
        ? "agent"
        : isParked(status)
          ? "paused"
          : inside(waits, from)
            ? "waits"
            : isNight(from, rules.nightFrom, rules.nightTo)
              ? "night"
              : workflowStep(workflow, status)?.handler.type === "member"
                ? "person"
                : "nobody";
      const last = time.at(-1);
      if (last?.kind === kind) last.to = edges[i + 1]!;
      else time.push({ kind, from, to: edges[i + 1]! });
    }
  }

  return {
    issueId: issue.id,
    firstCheck: first
      ? {
          at: first.at,
          held: first.verdicts.every((v) => v === "held"),
          runId: built?.id ?? null,
          runMs: built?.completed_at ? ms(built.completed_at) - ms(built.started_at) : null,
        }
      : null,
    checks: tables.map(({ at, verdicts }) => ({
      at,
      total: verdicts.length,
      notProven: verdicts.filter((v) => v === "not_proven").length,
      notHeld: verdicts.filter((v) => v === "not_held").length,
    })),
    delivery: endedAt !== null && wentAt !== undefined && wentAt <= endedAt ? { at: endedAt, ms: endedAt - wentAt } : null,
    time,
  };
}

/** The scores of cards read together, so that the end of one ends the wait of another. */
export function scoreCards(cards: readonly CardHistory[], rules: ScoreRules): CardScore[] {
  const ends = new Map(
    cards.flatMap(({ issue, timeline }) => {
      const at = rules.isDone(issue.status) ? movesOf(timeline).findLast((m) => rules.isDone(m.to))?.at : undefined;
      return at === undefined ? [] : [[issue.id, at] as const];
    }),
  );
  return cards.map((card) => scoreCard(card, rules, (id) => ends.get(id) ?? null));
}

/** A number, and the cards it was counted on. */
export interface Counted<T> {
  value: T;
  cards: string[];
}

export interface Period {
  from: number;
  to: number;
  /** Cards checked for the first time, and those where everything held. */
  checked: Counted<number>;
  held: Counted<number>;
  criteria: Counted<number>;
  notProven: Counted<number>;
  notHeld: Counted<number>;
  /** Median from the go to the end. Null when no card ended. */
  delivery: Counted<number | null>;
  /** Times a card was left with nobody for longer than allowed. */
  nobody: Counted<number>;
  time: Record<TimeKind, Counted<number>>;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function scorePeriod(scores: readonly CardScore[], from: number, to: number, nobodyAfter: number): Period {
  const during = (at: number) => at >= from && at < to;
  const count = (value: (score: CardScore) => number): Counted<number> => {
    const counted = scores.map((score) => [score.issueId, value(score)] as const).filter(([, n]) => n > 0);
    return { value: counted.reduce((sum, [, n]) => sum + n, 0), cards: counted.map(([id]) => id) };
  };
  const criteria = (key: "total" | "notProven" | "notHeld") =>
    count(({ checks }) => checks.filter(({ at }) => during(at)).reduce((sum, check) => sum + check[key], 0));
  const delivered = scores.filter(({ delivery }) => delivery && during(delivery.at));
  const spent = ({ from: a, to: b }: TimePart) => Math.max(0, Math.min(b, to) - Math.max(a, from));
  return {
    from,
    to,
    checked: count(({ firstCheck }) => (firstCheck && during(firstCheck.at) ? 1 : 0)),
    held: count(({ firstCheck }) => (firstCheck?.held && during(firstCheck.at) ? 1 : 0)),
    criteria: criteria("total"),
    notProven: criteria("notProven"),
    notHeld: criteria("notHeld"),
    delivery: { value: median(delivered.map(({ delivery }) => delivery!.ms)), cards: delivered.map(({ issueId }) => issueId) },
    // Counted where it starts, so that a week does not count it again.
    nobody: count(({ time }) => time.filter((part) => part.kind === "nobody" && part.to - part.from >= nobodyAfter && during(part.from)).length),
    time: Object.fromEntries(
      TIME_KINDS.map((kind) => [kind, count(({ time }) => time.filter((part) => part.kind === kind).reduce((sum, part) => sum + spent(part), 0))]),
    ) as Period["time"],
  };
}

/** The last `count` weeks, newest first. A week starts on Monday, on this computer's clock. */
export function lastWeeks(now: number, count: number): { from: number; to: number }[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return Array.from({ length: count }, (_, i) => {
    const from = new Date(start);
    from.setDate(from.getDate() - 7 * i);
    const to = new Date(from);
    to.setDate(to.getDate() + 7);
    return { from: from.getTime(), to: to.getTime() };
  });
}

export interface ModelScore {
  model: string;
  /** First checks of what this model made. */
  checks: Counted<number>;
  held: Counted<number>;
  /** Median length of the run that was checked. */
  run: number | null;
  /** Enough first checks to compare it with another. */
  comparable: boolean;
}

export function scoreModels(
  scores: readonly CardScore[],
  modelOf: ReadonlyMap<string, string>,
  since: number,
  enough: number,
): ModelScore[] {
  const checked = scores.flatMap(({ issueId, firstCheck }) => {
    const model = firstCheck?.runId ? modelOf.get(firstCheck.runId) : undefined;
    return firstCheck && model && firstCheck.at >= since ? [{ issueId, model, ...firstCheck }] : [];
  });
  return [...Map.groupBy(checked, ({ model }) => model)]
    .map(([model, list]) => {
      const held = list.filter((check) => check.held);
      return {
        model,
        checks: { value: list.length, cards: list.map(({ issueId }) => issueId) },
        held: { value: held.length, cards: held.map(({ issueId }) => issueId) },
        run: median(list.flatMap(({ runMs }) => (runMs === null ? [] : [runMs]))),
        comparable: list.length >= enough,
      };
    })
    // By how much was seen, never by who is best.
    .sort((a, b) => b.checks.value - a.checks.value || a.model.localeCompare(b.model));
}
