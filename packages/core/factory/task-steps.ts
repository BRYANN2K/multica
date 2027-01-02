/**
 * What the step bar and the strip of tasks say of a task, from its workflow,
 * its lane and its history. Pure: everything it needs comes in.
 */

import type { FactoryStep, FactoryTaskState, FactoryWorkflow, WorkflowLane } from "../types/factory";
import type { IssueWorkflow } from "../types/issue-workflow";

/** Statuses that stand beside the path; shown only while the task is on one. */
export const ASIDE: readonly string[] = ["backlog", "blocked", "cancelled"];

export type TaskStepState =
  | "passed"
  /** The task is on it and no person is asked. */
  | "current"
  /** The task is on it and waits for a person. */
  | "waiting"
  /** The task's lane does not go through it. */
  | "skipped"
  /** Not needed: never taken, or off the way from one step to the next. */
  | "optional"
  /** On the way, but the task was placed further on without it. */
  | "bypassed"
  | "upcoming"
  /** Stopped after too many returns. */
  | "held"
  /** Set to blocked, or waiting on other tasks. */
  | "blocked"
  /** Its last run failed. */
  | "failed";

export interface TaskStep {
  key: string;
  state: TaskStepState;
  /** The step the task is on. */
  current: boolean;
  /** Times the task was sent back to it. */
  returns: number;
  /** The task is on a status its workflow no longer lists. */
  missing: boolean;
}

export interface TaskStepHistory {
  /** Every step the task has been on, the current one included. */
  visited: ReadonlySet<string>;
  returns: ReadonlyMap<string, number>;
  /** The step left last: where a task set aside as blocked stood. */
  lastLeft?: string;
}

export interface TaskStepsInput {
  /** The workflow's steps, in order. */
  steps: readonly FactoryStep[];
  lanes?: readonly WorkflowLane[];
  defaultLaneKey?: string;
  status: string;
  laneKey?: string | null;
  /** Unknown while it loads: every step before the current one then reads as passed. */
  history?: TaskStepHistory;
  /** The task has finished its workflow. */
  done?: boolean;
  /** Another task it waits on is still open. */
  blocked?: boolean;
  held?: boolean;
  failed?: boolean;
  waiting?: boolean;
}

/** The lane a task is on; an unsorted one, or one on a removed lane, takes the default. */
export function laneOf(input: Pick<TaskStepsInput, "lanes" | "defaultLaneKey" | "laneKey">): string | null {
  const lanes = input.lanes ?? [];
  const known = (key: string | null | undefined) => lanes.find((lane) => lane.key === key)?.key;
  return known(input.laneKey) ?? known(input.defaultLaneKey) ?? lanes[0]?.key ?? null;
}

/** Whether a task on `lane` goes through a step. */
export function takes(step: FactoryStep, lane: string | null, lanes: readonly WorkflowLane[]): boolean {
  // Keys of removed lanes do not count.
  const own = (step.lane_keys ?? []).filter((key) => lanes.some((l) => l.key === key));
  return !lane || own.length === 0 || own.includes(lane);
}

/**
 * The workflow as a task on a lane goes through it, as the server reads it
 * (`Definition.ForLane`): without the steps the lane skips, and with each next
 * or send-back that named one moved on to the closest step taken, the same way.
 * The step the task is on stays, even off its lane.
 */
export function workflowForLane<W extends IssueWorkflow>(workflow: W, laneKey: string | null | undefined, status: string): W {
  const { lanes = [], default_lane_key: defaultLaneKey } = workflow as Pick<FactoryWorkflow, "lanes" | "default_lane_key">;
  const steps: readonly FactoryStep[] = workflow.steps;
  const lane = laneOf({ lanes, defaultLaneKey, laneKey });
  const skipped = new Set(steps.filter((step) => step.status_key !== status && !takes(step, lane, lanes)).map((step) => step.status_key));
  if (skipped.size === 0) return workflow;
  const closest = (from: string, direction: 1 | -1): string => {
    for (let i = steps.findIndex((step) => step.status_key === from); steps[i]; i += direction) {
      const key = steps[i]!.status_key;
      if (!skipped.has(key) && key !== "blocked") return key;
    }
    return "";
  };
  const kept = steps
    .filter((step) => !skipped.has(step.status_key))
    .map((step) => {
      const { next_status_key: next, back_status_key: back } = step;
      const moved = { ...step };
      if (next && skipped.has(next)) moved.next_status_key = closest(next, 1);
      if (back && skipped.has(back)) {
        const to = closest(back, -1);
        moved.back_status_key = to === step.status_key ? "" : to;
      }
      return moved;
    });
  return { ...workflow, steps: kept };
}

/** The steps gone through by following each one to its next. */
function wayOf(steps: readonly FactoryStep[]): Set<string> {
  const way = new Set<string>();
  for (let i = 0; i < steps.length; ) {
    const step = steps[i]!;
    way.add(step.status_key);
    const next = steps.findIndex((s) => s.status_key === step.next_status_key);
    i = next > i ? next : i + 1;
  }
  return way;
}

/** The steps of the bar, in the workflow's order, each with what it says of the task. */
export function taskSteps(input: TaskStepsInput): TaskStep[] {
  const { status, history, lanes = [] } = input;
  const seen = new Set<string>();
  const all = input.steps.filter((s) => s.status_key && !seen.has(s.status_key) && seen.add(s.status_key));
  const blockedStatus = status === "blocked";
  // A blocked task stays shown on the step it was set aside from.
  const stood = blockedStatus && history?.lastLeft && seen.has(history.lastLeft) ? history.lastLeft : undefined;
  const here = stood ?? status;
  const path = all.filter((s) => s.status_key === here || !ASIDE.includes(s.status_key));
  const missing = !seen.has(here);
  const at = path.findIndex((s) => s.status_key === here);
  const lane = laneOf(input);
  const way = wayOf(path.filter((s) => takes(s, lane, lanes)));

  const now: TaskStepState =
    blockedStatus || input.blocked
      ? "blocked"
      : input.held
        ? "held"
        : input.done
          ? "passed"
          : input.failed
            ? "failed"
            : input.waiting
              ? "waiting"
              : "current";

  const out = path.map((step, i): TaskStep => {
    const key = step.status_key;
    const visited = history?.visited.has(key) ?? false;
    const before = at >= 0 && i < at;
    let state: TaskStepState;
    if (i === at) state = now;
    else if (!takes(step, lane, lanes) && !visited) state = "skipped";
    // Where a task on a removed step stood is not known: only its history tells.
    else if (missing) state = visited ? "passed" : "upcoming";
    else if (before) state = !history || visited ? "passed" : way.has(key) && !step.optional ? "bypassed" : "optional";
    else state = way.has(key) && !step.optional ? "upcoming" : "optional";
    return { key, state, current: i === at, returns: history?.returns.get(key) ?? 0, missing: false };
  });
  if (missing) out.push({ key: here, state: now, current: true, returns: history?.returns.get(here) ?? 0, missing: true });
  return out;
}

/** Who has the task: the member looking, or an actor by id. */
export type TaskHolder =
  | { kind: "you" }
  | { kind: "agent" | "squad" | "member"; id: string };

export interface TaskHolderInput {
  state?: FactoryTaskState;
  assigneeType?: "agent" | "squad" | "member" | null;
  assigneeId?: string | null;
  runningAgentId?: string | null;
  /** Who a hold waits for. */
  holdPersonId?: string | null;
  /** The signed-in member. */
  me: string | null;
}

/**
 * Who has the task now, and whether it waits for a person. A task that waits
 * with no person named waits for the one looking.
 */
export function taskHolder(input: TaskHolderInput): { holder: TaskHolder | null; waiting: boolean } {
  const { state, assigneeType, assigneeId, runningAgentId, me } = input;
  const person = (id: string): TaskHolder => (id === me ? { kind: "you" } : { kind: "member", id });
  const member = assigneeType === "member" ? assigneeId : null;
  if (state === "waits") {
    const id = input.holdPersonId ?? member;
    return { holder: id ? person(id) : { kind: "you" }, waiting: true };
  }
  if (runningAgentId) return { holder: { kind: "agent", id: runningAgentId }, waiting: false };
  if (member) return { holder: person(member), waiting: true };
  if (assigneeType && assigneeType !== "member" && assigneeId)
    return { holder: { kind: assigneeType, id: assigneeId }, waiting: false };
  return { holder: null, waiting: false };
}

/**
 * The strip's order: by step, and inside a step as the factory listed them.
 * Tasks on a status the workflow no longer lists come last.
 */
export function orderByStep<T extends { status_key: string }>(tasks: readonly T[], stepKeys: readonly string[]): T[] {
  const rank = new Map(stepKeys.map((key, i) => [key, i]));
  const of = (task: T) => rank.get(task.status_key) ?? stepKeys.length;
  // Array sort is stable: the factory's order holds within a step.
  return [...tasks].sort((a, b) => of(a) - of(b));
}

/**
 * The task a studio opens when none is named: the one that waits for the person,
 * else one being worked on, else the first.
 */
export function defaultTask<T extends { holder: { you?: boolean } | null; working: boolean }>(
  tasks: readonly T[],
): T | null {
  return tasks.find((task) => task.holder?.you) ?? tasks.find((task) => task.working) ?? tasks[0] ?? null;
}
