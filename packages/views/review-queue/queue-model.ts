// What waits for the person to review: the open pull requests of their tasks,
// the one that waited longest first. A pull request whose checks still run, or
// whose task an agent still works on, is not theirs yet: it comes "soon".

import type { PlanCard } from "@multica/core/projects/plan";
import type { AgentTask, GitHubPullRequest, IssuePullRequestSummary } from "@multica/core/types";

export interface QueueActor {
  type: "agent" | "member" | "squad";
  id: string;
}

export interface QueueEntry {
  /** One per pull request of a task. */
  key: string;
  issueId: string;
  identifier: string;
  title: string;
  projectId: string | null;
  /** `owner/name#12`. */
  pullKey: string;
  summary: IssuePullRequestSummary;
  /** Null until the pull requests of the task were read. */
  pr: GitHubPullRequest | null;
  /** Who did the work: the last agent that ran, else whoever holds the task. */
  author: QueueActor | null;
  /** An agent is at work on the task now. */
  working: boolean;
  /** When it started to wait, in milliseconds. */
  since: number;
}

export interface Queue {
  /** Waits for the person, longest first. */
  waiting: QueueEntry[];
  /** Still being checked or worked on. */
  soon: QueueEntry[];
}

export const pullKeyOf = (pr: Pick<IssuePullRequestSummary, "repo_owner" | "repo_name" | "number">) =>
  `${pr.repo_owner}/${pr.repo_name}#${pr.number}`;

export const isOpenState = (state: string) => state !== "merged" && state !== "closed";

const RUNNING = new Set(["queued", "dispatched", "running", "waiting_local_directory"]);
export const isRunning = (task: Pick<AgentTask, "status">) => RUNNING.has(task.status);

/**
 * The tasks of a person that have a pull request to look at: those the plan asks
 * them something about, and those they opened or hold.
 */
export function queuedCards(
  cards: readonly PlanCard[],
  summaries: Readonly<Record<string, readonly IssuePullRequestSummary[]>>,
  userId: string | null,
): PlanCard[] {
  const mine = (card: PlanCard) =>
    card.ask !== null ||
    (userId !== null &&
      ((card.issue.creator_type === "member" && card.issue.creator_id === userId) ||
        (card.issue.assignee_type === "member" && card.issue.assignee_id === userId)));
  return cards.filter((card) => summaries[card.issue.id]?.some((pr) => isOpenState(pr.state)) && mine(card));
}

function authorOf(card: PlanCard, tasks: readonly AgentTask[] | undefined): QueueActor | null {
  let last: AgentTask | undefined;
  for (const task of tasks ?? []) if (!last || task.created_at > last.created_at) last = task;
  if (last?.agent_id) return { type: "agent", id: last.agent_id };
  const { assignee_type: type, assignee_id: id } = card.issue;
  return type && id ? { type, id } : null;
}

const time = (value: string | null | undefined, fallback = 0) => {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : fallback;
};

export function buildQueue(input: {
  cards: readonly PlanCard[];
  summaries: Readonly<Record<string, readonly IssuePullRequestSummary[]>>;
  /** Full pull requests of a task, once read. */
  pulls: ReadonlyMap<string, readonly GitHubPullRequest[]>;
  tasksByIssue: ReadonlyMap<string, AgentTask[]>;
  userId: string | null;
}): Queue {
  const waiting: QueueEntry[] = [];
  const soon: QueueEntry[] = [];
  for (const card of queuedCards(input.cards, input.summaries, input.userId)) {
    const { issue } = card;
    const tasks = input.tasksByIssue.get(issue.id);
    const working = tasks?.some(isRunning) ?? false;
    const read = input.pulls.get(issue.id);
    for (const summary of input.summaries[issue.id] ?? []) {
      if (!isOpenState(summary.state)) continue;
      const pr = read?.find((one) => one.id === summary.id) ?? null;
      // Read after the summary: it may be closed by now.
      if (pr && !isOpenState(pr.state)) continue;
      const entry: QueueEntry = {
        key: `${issue.id}:${summary.id}`,
        issueId: issue.id,
        identifier: issue.identifier,
        title: issue.title,
        projectId: issue.project_id,
        pullKey: pullKeyOf(summary),
        summary,
        pr,
        author: authorOf(card, tasks),
        working,
        since: time(pr?.pr_created_at, time(issue.last_activity_at ?? issue.updated_at)),
      };
      (working || (pr?.checks_running ?? 0) > 0 || summary.state === "draft" ? soon : waiting).push(entry);
    }
  }
  const oldest = (a: QueueEntry, b: QueueEntry) => a.since - b.since || a.key.localeCompare(b.key);
  return { waiting: waiting.sort(oldest), soon: soon.sort(oldest) };
}

/** The one to offer after `key`: the next in line that waits, else the first that does. */
export function nextAfter(queue: Queue, key: string | null): QueueEntry | null {
  const rest = queue.waiting.filter((entry) => entry.key !== key);
  const at = queue.waiting.findIndex((entry) => entry.key === key);
  return (at >= 0 ? queue.waiting.slice(at + 1).find((entry) => entry.key !== key) : undefined) ?? rest[0] ?? null;
}

export type CheckState = "failed" | "running" | "passed" | "none";

/** How the checks of a pull request stand, as far as the server knows. */
export function checkState(pr: GitHubPullRequest | null): { state: CheckState; passed: number; failed: number; total: number } {
  const passed = pr?.checks_passed ?? 0;
  const failed = pr?.checks_failed ?? 0;
  const total = pr?.checks_total ?? 0;
  const state: CheckState =
    !pr || pr.snapshot_available === false ? "none"
    : failed > 0 ? "failed"
    : (pr.checks_running ?? 0) > 0 ? "running"
    : total > 0 ? "passed"
    : "none";
  return { state, passed, failed, total };
}

export const hasConflicts = (pr: GitHubPullRequest | null) =>
  String(pr?.mergeable ?? "").toLowerCase() === "conflicting" || String(pr?.merge_state_status ?? "").toLowerCase() === "dirty";
