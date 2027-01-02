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
 * The server's verdicts when the task has any, the tables of its comments only
 * when it has none: the two are never mixed. Only an agent's pass counts.
 */
export function readCriteriaStand(
  spec: string,
  timeline: readonly TimelineEntry[],
  server: { verdicts: readonly IssueVerdict[]; cases: readonly IssueCase[] },
  words: VerdictTableWords,
): CriteriaStand {
  const blocking = server.cases.filter((c) => c.kind === "case" && c.blocking && c.result === "fail").map((c) => c.criterion);
  const stated = readSpecCriteria(spec, words);
  const stand = (lines: readonly { name: string; held: boolean }[], unreadIn: string | null = null): CriteriaStand => {
    const open = lines.filter((line) => !line.held).map((line) => line.name);
    return { result: lines.length > 0 ? { met: lines.length - open.length, total: lines.length, open } : null, unreadIn, blocking };
  };

  if (server.verdicts.length > 0) {
    const passes = (verdict: IssueVerdict | undefined) => verdict?.result === "pass" && verdict.author_type === "agent";
    const { byRow, others } = verdictsOf(stated, server.verdicts);
    return stand([
      ...stated.map((row, at) => ({ name: row.id, held: passes(byRow.get(at)) })),
      ...others.map((verdict) => ({ name: verdict.criterion, held: passes(verdict) })),
    ]);
  }

  const reading = readCriteria(timeline, words);
  if (!reading?.result) return stand([], reading?.commentId ?? null);
  const { verdicts } = reading.result;
  return stand([...new Set([...stated.map((row) => row.id), ...verdicts.keys()])].map((id) => ({ name: id, held: verdicts.get(id) === "held" })));
}
