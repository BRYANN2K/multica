// A task passed from studio to studio is one piece of work kept as several
// tasks. A list shows it once, where it is now, with the others behind it.

import type { Issue } from "../types";
import type { PassedIssue } from "../types/handoff";

export interface FoldedList<T> {
  issues: T[];
  /** By the id of the task shown: the others of its line, the first one first. */
  others: Map<string, PassedIssue[]>;
  /** By id: every task of a line, as the server names it. */
  passed: Map<string, PassedIssue>;
}

export function foldPassed<T extends Issue>(
  list: readonly T[],
  known: readonly PassedIssue[],
  /** Given up: the work is not there, whatever came last. */
  isDropped: (issue: PassedIssue) => boolean,
  /** Asked for by its own name: it stays, wherever the work went. */
  isNamed: (issue: T) => boolean,
): FoldedList<T> {
  const byId = new Map(known.map((issue) => [issue.id, issue]));
  const next = new Map<string, PassedIssue[]>();
  for (const issue of known) {
    if (!issue.passed_from || !byId.has(issue.passed_from)) continue;
    next.set(issue.passed_from, [...(next.get(issue.passed_from) ?? []), issue]);
  }
  const after = (id: string, seen = new Set<string>()): PassedIssue[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    return (next.get(id) ?? []).flatMap((issue) => [issue, ...after(issue.id, seen)]);
  };
  const before = (id: string): PassedIssue[] => {
    const line: PassedIssue[] = [];
    for (let at = byId.get(byId.get(id)?.passed_from ?? ""); at && at.id !== id && !line.includes(at); at = byId.get(at.passed_from ?? "")) line.unshift(at);
    return line;
  };
  /** Where the work is from this task on: one place, or several once it was split. */
  const now = (issue: PassedIssue, seen = new Set<string>()): PassedIssue[] => {
    if (seen.has(issue.id)) return [];
    seen.add(issue.id);
    const further = (next.get(issue.id) ?? []).flatMap((one) => now(one, seen));
    return further.length > 0 ? further : isDropped(issue) ? [] : [issue];
  };

  /** From a task given up, back to the last one that still leads somewhere. */
  const ends = (issue: PassedIssue): PassedIssue[] =>
    [issue, ...before(issue.id).reverse()].map((one) => now(one)).find((places) => places.length > 0) ?? [];

  const found = new Map(list.map((issue) => [issue.id, issue]));
  const shown = new Map<string, T>();
  const others = new Map<string, PassedIssue[]>();
  for (const issue of list) {
    const own = byId.get(issue.id);
    const places = own && !isNamed(issue) ? ends(own) : [];
    for (const end of places.length > 0 ? places : [issue]) {
      if (shown.has(end.id)) continue;
      shown.set(end.id, found.get(end.id) ?? standIn(issue, end as PassedIssue));
      const line = [...before(end.id), ...after(end.id)];
      if (line.length > 0) others.set(end.id, line);
    }
  }
  return { issues: [...shown.values()], others, passed: byId };
}

/** The task found by what an earlier one of its line says: that one's excerpt, its own name and place. */
function standIn<T extends Issue>(found: T, end: PassedIssue): T {
  return {
    ...found,
    ...end,
    number: Number(end.identifier.split("-").at(-1)) || 0,
    status_category: undefined,
    assignee_type: null,
    assignee_id: null,
  };
}
