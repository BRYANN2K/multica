// The left column of Pilot, as rows: what is stopped, open; what waits, one
// group for each step; then what is new, in one group of its own.

import type { InboxItem } from "@multica/core/types";
import type { Decision } from "./pilot-model";

/** Up to this many waiting decisions, their groups start open: folding them would hide nothing worth hiding. */
export const UNFOLDED_UP_TO = 8;

export const NEWS_KEY = "news";

export interface NewsRow {
  /** The notification that stands for its task. */
  item: InboxItem;
  /** How many notifications it stands for. */
  count: number;
  /** One of them names the person. */
  named?: boolean;
}

export type PilotRow =
  | { kind: "head"; key: "stopped" | "waiting"; count: number }
  | { kind: "group"; key: string; status: string; count: number; open: boolean }
  | { kind: "decision"; key: string; decision: Decision; grouped: boolean }
  | { kind: "news"; key: typeof NEWS_KEY; count: number; named: number; open: boolean }
  | { kind: "item"; key: string; news: NewsRow };

export const groupKey = (status: string) => `step:${status}`;
export const newsKey = (item: Pick<InboxItem, "id" | "issue_id">) => `news:${item.issue_id ?? item.id}`;

export function pilotRows({
  decisions,
  news,
  open,
  stepRank,
}: {
  decisions: readonly Decision[];
  news: readonly NewsRow[];
  /** The groups the person opened or folded. */
  open: Readonly<Record<string, boolean>>;
  /** Where the step of a decision stands in its workflow. */
  stepRank: (decision: Decision) => number;
}): PilotRow[] {
  const stopped = decisions.filter((d) => d.stopped || !d.card);
  const waiting = decisions.filter((d) => !d.stopped && d.card);
  const groups = new Map<string, { rank: number; list: Decision[] }>();
  for (const decision of waiting) {
    const status = decision.card!.issue.status;
    const rank = stepRank(decision);
    const group = groups.get(status);
    if (group) {
      group.list.push(decision);
      group.rank = Math.min(group.rank, rank);
    } else groups.set(status, { rank, list: [decision] });
  }
  // The order of the workflow, so that a group stays where it is as counts change.
  const ordered = [...groups].sort(([a, x], [b, y]) => x.rank - y.rank || a.localeCompare(b));

  const rows: PilotRow[] = [];
  const row = (decision: Decision, grouped: boolean): PilotRow => ({ kind: "decision", key: decision.key, decision, grouped });
  if (stopped.length > 0) rows.push({ kind: "head", key: "stopped", count: stopped.length }, ...stopped.map((d) => row(d, false)));
  if (waiting.length > 0) rows.push({ kind: "head", key: "waiting", count: waiting.length });
  ordered.forEach(([status, group], index) => {
    const key = groupKey(status);
    const isOpen = open[key] ?? (waiting.length <= UNFOLDED_UP_TO || (stopped.length === 0 && index === 0));
    rows.push({ kind: "group", key, status, count: group.list.length, open: isOpen });
    if (isOpen) rows.push(...group.list.map((d) => row(d, true)));
  });
  const newsOpen = open[NEWS_KEY] ?? false;
  rows.push({ kind: "news", key: NEWS_KEY, count: news.length, named: news.filter((entry) => entry.named).length, open: newsOpen });
  if (newsOpen) rows.push(...news.map((entry): PilotRow => ({ kind: "item", key: newsKey(entry.item), news: entry })));
  return rows;
}

/** A row the arrows and J and K stop on: every one but a plain heading. */
export type PickRow = Exclude<PilotRow, { kind: "head" }>;
export const pickRows = (rows: readonly PilotRow[]): PickRow[] => rows.filter((row): row is PickRow => row.kind !== "head");

/** A row that is read on the right. */
export const isRead = (row: PickRow | undefined): row is Extract<PickRow, { kind: "decision" | "item" }> =>
  row?.kind === "decision" || row?.kind === "item";

/**
 * The row the cursor is on. One that left, because it was settled, gives its
 * place to what took it: the next decision, else the one before.
 */
export function cursorRow(rows: readonly PickRow[], selected: string | undefined, place: number): PickRow | undefined {
  const found = rows.find((row) => row.key === selected);
  if (found) return found;
  const at = Math.min(place, Math.max(0, rows.length - 1));
  const after = rows.slice(at).find((row) => row.kind === "decision");
  if (after) return after;
  for (let i = at - 1; i >= 0; i--) if (rows[i]!.kind === "decision") return rows[i];
  return rows[at];
}
