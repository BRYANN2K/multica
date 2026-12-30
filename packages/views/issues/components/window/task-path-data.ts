import type { Visit } from "../../utils/workflow-history";

export interface PathStep {
  status: string;
  /** Null when the card never was here, or when how long is not recorded. */
  duration: number | null;
  visited: boolean;
  current: boolean;
}

export interface PathReturn {
  from: number;
  to: number;
  count: number;
  /** Arcs that would cross stack on their own line, the shortest lowest. */
  lane: number;
}

/** The steps of a workflow with what the history says of each, and the moves back. */
export function taskPath(steps: readonly string[], status: string, visits: readonly Visit[]) {
  // A status the workflow no longer lists still has to show where the card is.
  const keys = steps.includes(status) ? steps : [...steps, status];
  const path: PathStep[] = keys.map((key) => {
    const here = visits.filter((visit) => visit.status === key);
    const known = here.flatMap((visit) => visit.duration ?? []);
    return {
      status: key,
      duration: known.length > 0 ? known.reduce((sum, ms) => sum + ms, 0) : null,
      visited: here.length > 0,
      current: key === status,
    };
  });
  const returns: PathReturn[] = [];
  for (let i = 1; i < visits.length; i++) {
    const from = keys.indexOf(visits[i - 1]!.status ?? "");
    const to = keys.indexOf(visits[i]!.status ?? "");
    if (from < 0 || to < 0 || to >= from) continue;
    const same = returns.find((r) => r.from === from && r.to === to);
    if (same) same.count++;
    else returns.push({ from, to, count: 1, lane: 0 });
  }
  returns.sort((a, b) => a.from - a.to - (b.from - b.to));
  returns.forEach((back, i) => {
    const taken = new Set(returns.slice(0, i).filter((r) => r.to < back.from && back.to < r.from).map((r) => r.lane));
    while (taken.has(back.lane)) back.lane++;
  });
  return { steps: path, returns };
}
