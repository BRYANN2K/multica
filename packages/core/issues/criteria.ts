import type { TimelineEntry } from "../types";
import { isDeletedComment } from "./comment-deletion";

export type Verdict = "held" | "not_held" | "not_proven";

export interface CriteriaVerdicts {
  /** The verdict of each criterion, by identifier. */
  verdicts: ReadonlyMap<string, Verdict>;
  met: number;
  total: number;
}

export interface CriteriaReading {
  /** The newest comment that holds a table of verdicts. */
  commentId: string;
  /** Null when a table could not be read with certainty: show the link only. */
  result: CriteriaVerdicts | null;
}

/** How agents write their verdicts here. Each field takes several words, separated by commas. */
export interface VerdictTableWords {
  /** Title of the column that names the criteria. */
  criterion: string;
  /** Title of the column that holds the verdicts. */
  verdict: string;
  held: string;
  notHeld: string;
  notProven: string;
}

export const DEFAULT_VERDICT_TABLE: VerdictTableWords = {
  criterion: "AC",
  verdict: "Verdict",
  held: "Tenu, Held, Met",
  notHeld: "Pas tenu, Not held, Not met",
  notProven: "Pas prouvé, Not proven",
};

export function isOneOf(cell: string | undefined, words: string): boolean {
  const text = cell?.toLowerCase();
  return !!text && words.toLowerCase().split(",").some((w) => w.trim() === text);
}

const CRITERION = /^[A-Z0-9]+(?:-[A-Z0-9]+)*-\d+[a-z]?$/i;

/** The cells of a table's line as they are written. */
export function rawCells(line: string): string[] | null {
  // The pipes at both ends are optional, and one inside a cell is written `\|`.
  const parts = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/);
  return parts.length < 2 ? null : parts.map((c) => c.replace(/\\\|/g, "|").trim());
}

/** The same without marks, to compare them. */
export function cells(line: string): string[] | null {
  return rawCells(line)?.map((c) => c.replace(/[*`_]/g, "").trim()) ?? null;
}

function verdictOf(cell: string | undefined, words: VerdictTableWords): Verdict | null {
  if (isOneOf(cell, words.held)) return "held";
  if (isOneOf(cell, words.notHeld)) return "not_held";
  if (isOneOf(cell, words.notProven)) return "not_proven";
  return null;
}

/** `79-1, 79-2` and `AC-3 à AC-5`. Null when a part is not an identifier. */
export function identifiers(cell: string): string[] | null {
  const out: string[] = [];
  for (const part of cell.split(/\s*(?:,|;|\bet\b|\band\b)\s*/).filter(Boolean)) {
    const range = /^(\S+?)-(\d+)\s*(?:à|to|→|\.\.)\s*(?:(\S+?)-)?(\d+)$/i.exec(part);
    if (range) {
      const [, start, from, end, to] = range;
      const first = Number(from);
      const last = Number(to);
      if ((end && end !== start) || last < first || last - first > 200) return null;
      for (let n = first; n <= last; n++) out.push(`${start}-${n}`);
    } else if (CRITERION.test(part)) out.push(part);
    else return null;
  }
  return out.length > 0 ? out : null;
}

/** The verdict table of a comment: `null` when it has none, `"unreadable"` when a row is not clear. */
export function readVerdictTable(content: string, words: VerdictTableWords): Map<string, Verdict> | "unreadable" | null {
  const lines = content.split("\n");
  let head = -1;
  let idAt = -1;
  let verdictAt = -1;
  for (let i = 0; i < lines.length && head === -1; i++) {
    const titles = cells(lines[i]!) ?? [];
    idAt = titles.findIndex((c) => isOneOf(c, words.criterion));
    verdictAt = titles.findIndex((c) => isOneOf(c, words.verdict));
    if (idAt !== -1 && verdictAt !== -1) head = i;
  }
  if (head === -1) return null;
  const found = new Map<string, Verdict>();
  for (const line of lines.slice(head + 2)) {
    const row = cells(line);
    if (!row) break;
    const ids = identifiers(row[idAt] ?? "");
    const verdict = verdictOf(row[verdictAt], words);
    if (!ids || !verdict) return "unreadable";
    for (const id of ids) {
      if (found.has(id)) return "unreadable";
      found.set(id, verdict);
    }
  }
  return found.size > 0 ? found : "unreadable";
}

/** The verdict a cell starts with, whatever it adds: `Not held (round 1/3)`. */
export function looseVerdictOf(cell: string | undefined, words: VerdictTableWords): Verdict | null {
  return verdictOf(cell?.split(/\s*[(,;:]/)[0]?.trim(), words);
}

/**
 * The verdict of each row of a comment's tables, whatever the rows are called.
 * Enough to count them; `readVerdictTable` says which criterion each is about.
 */
export function readVerdictRows(content: string, words: VerdictTableWords): Verdict[] {
  const found: Verdict[] = [];
  let verdictAt = -1;
  for (const line of content.split("\n")) {
    const row = cells(line);
    if (!row) verdictAt = -1;
    else if (verdictAt === -1) verdictAt = row.findIndex((c) => isOneOf(c, words.verdict));
    else {
      const verdict = looseVerdictOf(row[verdictAt], words);
      if (verdict) found.push(verdict);
    }
  }
  return found;
}

/**
 * Where a card's criteria stand: the last table that covers all of them,
 * corrected by the partial checks after it. Only agents' tables count.
 */
export function readCriteria(timeline: readonly TimelineEntry[], words: VerdictTableWords): CriteriaReading | null {
  const tables = timeline
    .filter((e) => e.type === "comment" && e.actor_type === "agent" && !isDeletedComment(e))
    .map((e) => ({ id: e.id, at: e.created_at, table: readVerdictTable(e.content ?? "", words) }))
    .filter((e) => e.table !== null)
    .sort((a, b) => a.at.localeCompare(b.at));
  const newest = tables.at(-1);
  if (!newest) return null;
  const unreadable = { commentId: newest.id, result: null };

  // A table that cannot be read makes everything before it out of date.
  const cut = tables.findLastIndex((t) => t.table === "unreadable");
  const readable = tables.slice(cut + 1).map((t) => t.table as Map<string, Verdict>);
  const all = new Set(readable.flatMap((t) => [...t.keys()]));
  const full = readable.findLastIndex((t) => t.size === all.size);
  // After an unreadable one, a partial recheck could pass for the full list.
  if (full === -1 || (cut !== -1 && !coversEarlier(tables.slice(0, cut), all))) return unreadable;

  const verdicts = new Map(readable[full]!);
  for (const table of readable.slice(full + 1)) for (const [id, verdict] of table) verdicts.set(id, verdict);
  const met = [...verdicts.values()].filter((v) => v === "held").length;
  return { commentId: newest.id, result: { verdicts, met, total: verdicts.size } };
}

function coversEarlier(earlier: readonly { table: Map<string, Verdict> | "unreadable" | null }[], all: ReadonlySet<string>): boolean {
  const seen = earlier.flatMap((t) => (t.table instanceof Map ? [...t.table.keys()] : []));
  return seen.length > 0 && seen.every((id) => all.has(id));
}
