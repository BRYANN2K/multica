/**
 * The live numbers of a map. A server with the factory endpoints answers in one
 * read; an older one answers 404, and the same shape is then built from issue
 * lists, the run snapshot and the inbox.
 */

import type {
  AgentTask,
  FactoryLive,
  FactoryStep,
  FactoryStepLive,
  FactoryTask,
  FactoryTaskState,
  Issue,
} from "@multica/core/types";
import { STATE_ORDER } from "./heap";

export const emptyStates = (): Record<FactoryTaskState, number> => ({ failed: 0, waits: 0, working: 0, queued: 0, idle: 0 });

const RUNNING = new Set(["running", "waiting_local_directory"]);
const QUEUED = new Set(["queued", "dispatched", "deferred"]);

export interface RunSummary {
  running: string | null;
  queued: boolean;
  failed: boolean;
}

/** What the runs of each issue say now. A newer run hides an older failure. */
export function runsByIssue(runs: readonly AgentTask[]): Map<string, RunSummary> {
  const out = new Map<string, RunSummary & { last: string; ok: string }>();
  for (const run of runs) {
    if (!run.issue_id) continue;
    const found = out.get(run.issue_id) ?? { running: null, queued: false, failed: false, last: "", ok: "" };
    const at = run.completed_at ?? run.started_at ?? run.created_at ?? "";
    if (RUNNING.has(run.status)) found.running = run.agent_id;
    else if (QUEUED.has(run.status)) found.queued = true;
    else if (run.status === "failed") {
      if (at > found.last) found.last = at;
    } else if (at > found.ok) found.ok = at;
    found.failed = found.last > found.ok && !found.running && !found.queued;
    out.set(run.issue_id, found);
  }
  return out;
}

export function stateOf(issue: Pick<Issue, "id">, step: Pick<FactoryStep, "handler"> | undefined, run: RunSummary | undefined, waiting: ReadonlySet<string>): FactoryTaskState {
  if (run?.failed) return "failed";
  if (waiting.has(issue.id) || (step?.handler.type === "member" && !run?.running)) return "waits";
  if (run?.running) return "working";
  if (run?.queued) return "queued";
  return "idle";
}

export function toTask(issue: Issue, state: FactoryTaskState, running: string | null): FactoryTask {
  const lane = (issue as { lane_key?: string | null }).lane_key;
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    project_id: issue.project_id,
    status_key: issue.status,
    lane_key: lane ?? null,
    state,
    assignee_type: issue.assignee_type,
    assignee_id: issue.assignee_id,
    running_agent_id: running,
    entered_at: issue.updated_at,
    returns: 0,
  };
}

/** Failed first, then waiting, working, queued, idle; the oldest of each first. */
export const byUrgency = (a: FactoryTask, b: FactoryTask) =>
  STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || a.entered_at.localeCompare(b.entered_at);

export interface StepIssues {
  status_key: string;
  issues: Issue[];
  /** All of them, when the list was cut. */
  total: number;
}

export function liveFromIssues(input: {
  workflowId: string;
  steps: readonly FactoryStep[];
  lists: readonly StepIssues[];
  runs: readonly AgentTask[];
  waiting: ReadonlySet<string>;
  perStep?: number;
}): FactoryLive {
  const runs = runsByIssue(input.runs);
  const stepByKey = new Map(input.steps.map((s) => [s.status_key, s]));
  const steps: FactoryStepLive[] = input.lists.map((list) => {
    const step = stepByKey.get(list.status_key);
    const tasks = list.issues
      .map((issue) => {
        const run = runs.get(issue.id);
        return toTask(issue, stateOf(issue, step, run, input.waiting), run?.running ?? null);
      })
      .sort(byUrgency);
    const by_state = emptyStates();
    for (const task of tasks) by_state[task.state]++;
    const total = Math.max(list.total, tasks.length);
    // Tasks beyond the loaded page are counted as resting: nothing is known of them.
    by_state[step?.handler.type === "member" ? "waits" : "idle"] += total - tasks.length;
    return {
      status_key: list.status_key,
      total,
      by_state,
      median_seconds: null,
      passages: 0,
      returns: 0,
      agent_ids: [...new Set(tasks.flatMap((t) => (t.running_agent_id ? [t.running_agent_id] : [])))],
      tasks: tasks.slice(0, input.perStep ?? 50),
    };
  });
  return { workflow_id: input.workflowId, steps, lost: 0, days: 0, generated_at: new Date().toISOString() };
}

export interface LiveEvent {
  kind: "moved" | "started" | "failed";
  taskId: string;
  from: string;
  to: string;
  agentId: string | null;
}

/** What changed between two reads, for the travels and the waves. */
export function liveEvents(before: FactoryLive | null, after: FactoryLive, limit = 8): LiveEvent[] {
  if (!before || before.workflow_id !== after.workflow_id) return [];
  const old = new Map(before.steps.flatMap((s) => s.tasks).map((t) => [t.id, t]));
  const out: LiveEvent[] = [];
  for (const step of after.steps) {
    for (const task of step.tasks) {
      const was = old.get(task.id);
      if (!was) continue;
      if (was.status_key !== task.status_key)
        out.push({ kind: "moved", taskId: task.id, from: was.status_key, to: task.status_key, agentId: task.running_agent_id ?? null });
      else if (task.state === "working" && was.state !== "working")
        out.push({ kind: "started", taskId: task.id, from: task.status_key, to: task.status_key, agentId: task.running_agent_id ?? null });
      else if (task.state === "failed" && was.state !== "failed")
        out.push({ kind: "failed", taskId: task.id, from: task.status_key, to: task.status_key, agentId: null });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
