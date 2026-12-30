import type { AgentTask, Issue, IssueBlocker, IssueWaitingSummaryRow, IssueWorkflow, IssueWorkflowStep } from "../types";

/** Who has an open card, or what it waits for. Every card has exactly one. */
export type CardOwner =
  /** A run is going, or asked for and about to start. */
  | { kind: "agent"; agentId: string; since: number; started: boolean }
  /** Its step belongs to a person. `memberId` is null when only a squad of people is known. */
  | { kind: "person"; memberId: string }
  /** Open cards it is blocked by, and the wakeup that brings it back. */
  | { kind: "waits"; blockers: IssueBlocker[]; wait: IssueWaitingSummaryRow | null }
  | { kind: "backlog" }
  /** Nothing holds it, but what it could wait for was not read: no alarm. */
  | { kind: "unknown" }
  | { kind: "nobody"; since: number; agentId: string | null };

export interface OwnerInput {
  issue: Issue;
  /** Runs of this card, any status. */
  tasks: readonly AgentTask[];
  /** The step of the card's workflow that matches its status. */
  step: IssueWorkflowStep | null;
  wait: IssueWaitingSummaryRow | null;
  /** False when the waits of the workspace could not be read. */
  waitsKnown: boolean;
  /** A parked status: the card was put aside on purpose. */
  parked: boolean;
}

const STARTING: ReadonlySet<AgentTask["status"]> = new Set([
  "queued",
  "dispatched",
  "waiting_local_directory",
]);

function ms(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function workflowStep(workflow: IssueWorkflow | null, status: string): IssueWorkflowStep | null {
  return workflow?.steps.find((s) => s.status_key === status) ?? null;
}

/** The blockers that still hold a card. */
export function openBlockers(issue: Pick<Issue, "blocked_by">): IssueBlocker[] {
  return (issue.blocked_by ?? []).filter((b) => !b.closed);
}

/** The agent that should work on a card: its step's, else the one it is assigned to. */
export function cardAgent(issue: Pick<Issue, "assignee_type" | "assignee_id">, step: IssueWorkflowStep | null): string | null {
  if (step?.handler.type === "agent" && step.handler.id) return step.handler.id;
  return issue.assignee_type === "agent" ? issue.assignee_id : null;
}

function cardPerson(issue: Issue, step: IssueWorkflowStep | null): string | null {
  if (issue.assignee_type === "member" && issue.assignee_id) return issue.assignee_id;
  return step?.handler.type === "member" ? (step.handler.id ?? null) : null;
}

/** First match wins: a run, a person, a named wait, the backlog, then nobody. */
export function cardOwner({ issue, tasks, step, wait, waitsKnown, parked }: OwnerInput): CardOwner {
  const running = tasks.find((t) => t.status === "running");
  if (running) {
    return { kind: "agent", agentId: running.agent_id, since: ms(running.started_at ?? running.created_at), started: true };
  }
  const starting = tasks.find((t) => STARTING.has(t.status));
  if (starting) {
    return { kind: "agent", agentId: starting.agent_id, since: ms(starting.created_at), started: false };
  }
  const memberId = cardPerson(issue, step);
  if (memberId) return { kind: "person", memberId };
  const blockers = openBlockers(issue);
  if (blockers.length > 0 || (issue.blocked_count ?? 0) > 0 || wait) return { kind: "waits", blockers, wait };
  if (parked) return { kind: "backlog" };
  if (!waitsKnown) return { kind: "unknown" };
  const lastRun = Math.max(0, ...tasks.map((t) => ms(t.completed_at)));
  return {
    kind: "nobody",
    since: Math.max(ms(issue.updated_at), ms(issue.last_activity_at), lastRun),
    agentId: cardAgent(issue, step),
  };
}

/** Whether a card has had nobody for `after` milliseconds, long enough to say so. */
export function isAbandoned(owner: CardOwner, now: number, after: number): boolean {
  return owner.kind === "nobody" && now - owner.since >= after;
}

/** What was already reported, by card: the moment it was left alone. */
export type NobodyNotices = Readonly<Record<string, number>>;

/**
 * Which cards to report now, and what to remember. A card is reported once.
 * It can be reported again only after someone had it in between. Cards missing
 * from `owners` are forgotten, so the record cannot grow.
 */
export function nobodyNotices(
  owners: ReadonlyMap<string, CardOwner>,
  reported: NobodyNotices,
  now: number,
  after: number,
): { notify: string[]; reported: NobodyNotices } {
  const notify: string[] = [];
  const next: Record<string, number> = {};
  for (const [issueId, owner] of owners) {
    const before = reported[issueId];
    // Unread waits say nothing about the card: keep what was known.
    if (owner.kind === "unknown" && before !== undefined) next[issueId] = before;
    if (owner.kind !== "nobody") continue;
    // A comment moves `since` without giving the card to anyone.
    if (before !== undefined) next[issueId] = before;
    else if (isAbandoned(owner, now, after)) {
      next[issueId] = owner.since;
      notify.push(issueId);
    }
  }
  return { notify, reported: next };
}

const NO_REPORT_REASONS: ReadonlySet<string> = new Set([
  "runtime_offline",
  "runtime_recovery",
  "runtime_reconnect_timeout",
]);

/** Whether a run stopped because its machine was lost, not because of its work. */
export function endedWithoutReport(task: Pick<AgentTask, "status" | "failure_reason">): boolean {
  return task.status === "failed" && NO_REPORT_REASONS.has(task.failure_reason ?? "");
}

/** Time left to the server's own retry before the app steps in. */
const RESTART_AFTER_MS = 60_000;

/**
 * The agent to restart by itself on a card, or null. Only a run that crashed,
 * only once at a given step, and only after a person approved something: a step
 * of theirs comes before this one in the workflow.
 */
export function agentToRestart({
  issue,
  owner,
  tasks,
  workflow,
  restartedAt,
  now,
}: {
  issue: Pick<Issue, "status">;
  owner: CardOwner;
  tasks: readonly AgentTask[];
  workflow: IssueWorkflow | null;
  /** The step this card was already restarted at. */
  restartedAt: string | undefined;
  now: number;
}): string | null {
  if (owner.kind !== "nobody" || !owner.agentId || restartedAt === issue.status) return null;
  if (now - owner.since < RESTART_AFTER_MS) return null;
  const last = tasks
    .filter((t) => t.completed_at)
    .reduce<AgentTask | null>((a, b) => (a && ms(a.completed_at) >= ms(b.completed_at) ? a : b), null);
  if (last?.status !== "failed" || last.agent_id !== owner.agentId) return null;
  const steps = workflow?.steps ?? [];
  const at = steps.findIndex((s) => s.status_key === issue.status);
  return steps.slice(0, Math.max(at, 0)).some((s) => s.handler.type === "member") ? owner.agentId : null;
}
