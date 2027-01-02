// Where a task stands on its criteria. One reading for every place that shows
// it or merges on it, so that no two of them can disagree.

import type { IssueCase, IssueVerdict, TimelineEntry } from "../types";
import { readCriteria, type VerdictTableWords } from "./criteria";
import { readSpecCriteria } from "./proofs";

export interface CriteriaStand {
  /** Null when nobody judged the criteria, or when what was written cannot be read with certainty. */
  result: {
    met: number;
    total: number;
    /** Every criterion without a pass: failed, being checked, not proven or never looked at. */
    open: string[];
  } | null;
  /** The comment whose table could not be read. */
  unreadIn: string | null;
  /** Cases that failed and keep the task from going on. */
  blocking: string[];
}

const same = (value: string | null) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** The line a server verdict is about, known by its number or its words. */
export function rowOf(rows: readonly { id: string; text: string | null }[], criterion: string): number {
  const name = same(criterion);
  return name ? rows.findIndex((row) => same(row.id) === name || same(row.text) === name) : -1;
}

/** The server's verdict of each line, the newest when one was named in two ways, and those no line names. */
export function verdictsOf(rows: readonly { id: string; text: string | null }[], verdicts: readonly IssueVerdict[]) {
  const byRow = new Map<number, IssueVerdict>();
  const others: IssueVerdict[] = [];
  for (const verdict of verdicts.toSorted((a, b) => a.updated_at.localeCompare(b.updated_at))) {
    if (!same(verdict.criterion)) continue;
    const at = rowOf(rows, verdict.criterion);
    if (at >= 0) byRow.set(at, verdict);
    else others.push(verdict);
  }
  return { byRow, others: others.sort((a, b) => a.position - b.position) };
}

/**
 * Whether the server's verdicts are the source of a task: as soon as an agent
 * recorded one there. A person's own only correct the lines of the tables.
 */
export const isServerSource = (verdicts: readonly IssueVerdict[]): boolean => verdicts.some((v) => v.author_type === "agent");

/** A pass or a fail. An unknown takes back what its author said. */
export const isJudged = (verdict: IssueVerdict | undefined): verdict is IssueVerdict => verdict?.result === "pass" || verdict?.result === "fail";

/**
 * The server's verdicts once an agent gave one there, the tables of the
 * comments before that: one never fills what the other lacks. A person has the
 * last word on a line in both cases.
 */
export function readCriteriaStand(
  spec: string,
  timeline: readonly TimelineEntry[],
  server: { verdicts: readonly IssueVerdict[]; cases: readonly IssueCase[] },
  words: VerdictTableWords,
): CriteriaStand {
  const blocking = server.cases.filter((c) => c.kind === "case" && c.blocking && c.result === "fail").map((c) => c.criterion);
  const fromServer = isServerSource(server.verdicts);
  const reading = fromServer ? null : readCriteria(timeline, words);
  const unreadIn = reading && !reading.result ? reading.commentId : null;
  const table = reading?.result?.verdicts;

  const rows: { id: string; text: string | null }[] = readSpecCriteria(spec, words);
  // What a person says of a list nobody can read is not the whole of it.
  const unlisted = unreadIn !== null && rows.length === 0;
  for (const id of table?.keys() ?? []) if (!rows.some((row) => row.id === id)) rows.push({ id, text: null });

  const { byRow, others } = verdictsOf(rows, server.verdicts);
  const named = fromServer ? others : others.filter(isJudged);
  if (unlisted || (!fromServer && !table && named.length === 0 && ![...byRow.values()].some(isJudged))) return { result: null, unreadIn, blocking };
  const held = (own: IssueVerdict | undefined, id?: string) => (isJudged(own) ? own.result === "pass" : id !== undefined && table?.get(id) === "held");
  const open = [
    ...rows.flatMap((row, at) => (held(byRow.get(at), row.id) ? [] : [row.id])),
    ...named.flatMap((verdict) => (held(verdict) ? [] : [verdict.criterion])),
  ];
  const total = rows.length + named.length;
  return { result: total > 0 ? { met: total - open.length, total, open } : null, unreadIn, blocking };
}
