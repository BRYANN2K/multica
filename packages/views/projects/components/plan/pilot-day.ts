import type { AgentTask } from "@multica/core/types";

/** A run as the day draws it. */
export interface DayRun {
  start: number;
  end: number;
  /** Set on a run that ended well on an issue: the day marks it. */
  delivered: string | null;
}

const HOUR = 3_600_000;

/** Midnight of the day `now` falls in, where the person reads from. */
export function dayStart(now: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(now);
  const at = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return now - (now % 1000) - (at("hour") * 3600 + at("minute") * 60 + at("second")) * 1000;
}

/** The part of each run that falls between `from` and `now`. A run that never started is none. */
export function runsOfDay(tasks: readonly AgentTask[], from: number, now: number): DayRun[] {
  const runs: DayRun[] = [];
  for (const task of tasks) {
    if (!task.started_at) continue;
    const started = Date.parse(task.started_at);
    const ended = task.completed_at ? Date.parse(task.completed_at) : now;
    if (!(ended >= from) || !(started <= now)) continue;
    runs.push({
      start: Math.max(from, started),
      end: Math.min(now, ended),
      delivered: task.status === "completed" && task.completed_at && task.issue_id ? task.issue_id : null,
    });
  }
  return runs.sort((a, b) => a.start - b.start);
}

/** Where the drawing starts: the hour of the first run of anyone today. */
export function dayFrom(runs: readonly (readonly DayRun[])[], from: number, now: number): number {
  const first = Math.min(...runs.flatMap((list) => (list[0] ? [list[0].start] : [])));
  // At least an hour is drawn, so that a day just begun is not one spike.
  return Math.max(from, Math.min(now - HOUR, Number.isFinite(first) ? from + Math.floor((first - from) / HOUR) * HOUR : now - HOUR));
}

/** How much of each slice of time was spent running, several runs at once adding up. */
export function ridge(runs: readonly DayRun[], from: number, to: number, slices: number): number[] {
  const width = (to - from) / slices;
  let values = Array.from({ length: slices }, (_, i) => {
    const left = from + i * width;
    return runs.reduce((sum, run) => sum + Math.max(0, Math.min(left + width, run.end) - Math.max(left, run.start)), 0) / width;
  });
  // Two light passes: a short run stays seen, and its edges are not walls.
  for (let pass = 0; pass < 2; pass++) {
    values = values.map((value, i) => ((values[i - 1] ?? 0) + 2 * value + (values[i + 1] ?? 0)) / 4);
  }
  return values;
}

/** Whole hours to write under the drawing, about `count` of them. */
export function hourMarks(from: number, to: number, count = 4): number[] {
  const step = Math.max(1, Math.ceil((to - from) / HOUR / count)) * HOUR;
  const marks: number[] = [];
  // The last one leaves room for the word that says now.
  for (let at = from; at < to - step / 2; at += step) marks.push(at);
  return marks;
}

/** `1:14`, or `2:03:09` past an hour. */
export function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}
