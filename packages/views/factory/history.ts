/** The path one task took, read from its status changes. */

import type { TimelineEntry } from "@multica/core/types";

export interface StepVisit {
  /** Seconds spent on the step, every visit added up. */
  seconds: number;
  visits: number;
  /** When it was last there. */
  last: number;
}

export interface TaskHistory {
  steps: Map<string, StepVisit>;
  /** Times it came back to a step earlier in the path. */
  returns: Map<string, number>;
  /** When it entered the step it is on. */
  since: number;
}

export function historyOf(
  timeline: readonly TimelineEntry[],
  task: { status: string; created_at: string },
  order: readonly string[],
  now = Date.now(),
): TaskHistory {
  const moves = timeline
    .filter((e) => e.type === "activity" && e.action === "status_changed")
    .flatMap((e) => {
      const from = String(e.details?.from ?? "");
      const to = String(e.details?.to ?? "");
      const at = Date.parse(e.created_at);
      return to && Number.isFinite(at) ? [{ from, to, at }] : [];
    })
    .sort((a, b) => a.at - b.at);

  const steps = new Map<string, StepVisit>();
  const returns = new Map<string, number>();
  const spend = (key: string, start: number, end: number) => {
    const visit = steps.get(key) ?? { seconds: 0, visits: 0, last: 0 };
    visit.seconds += Math.max(0, (end - start) / 1000);
    visit.visits += 1;
    visit.last = end;
    steps.set(key, visit);
  };

  let current = moves[0]?.from || task.status;
  let start = Date.parse(task.created_at) || moves[0]?.at || now;
  for (const move of moves) {
    spend(current, start, move.at);
    const before = order.indexOf(current);
    const after = order.indexOf(move.to);
    if (before >= 0 && after >= 0 && after < before) returns.set(move.to, (returns.get(move.to) ?? 0) + 1);
    current = move.to;
    start = move.at;
  }
  // The status on the task wins over a timeline that has not caught up.
  if (current !== task.status) {
    spend(current, start, now);
    current = task.status;
    start = now;
  }
  spend(current, start, now);
  return { steps, returns, since: start };
}
