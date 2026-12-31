// Everything that waits for the person, as one list: what the plan asks, the
// runs that failed or ran out of quota, the checks that failed, and the notices
// that ask for an action. One count, the length of this list.

import { failureClassOf } from "@multica/core/dashboard";
import type { PlanCard } from "@multica/core/projects/plan";
import type { AgentTask, InboxItem } from "@multica/core/types";
import { checkState, isRunning, type QueueEntry } from "../../../review-queue/queue-model";

export type DecisionKind = NonNullable<PlanCard["ask"]> | "failed" | "quota" | "checks" | "notice";

export interface Decision {
  key: string;
  kind: DecisionKind;
  issueId: string | null;
  /** The open task it is about, when the plan holds it. */
  card: PlanCard | null;
  /** The run that asks or failed. */
  task: AgentTask | null;
  /** The pull request whose checks failed. */
  entry: QueueEntry | null;
  notice: InboxItem | null;
  agentId: string | null;
  /** Nothing goes on until the person acts. */
  stopped: boolean;
  /** When it started to wait, in milliseconds. */
  since: number;
}

const time = (value: string | null | undefined) => {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : 0;
};

/** The last run of a task that says something: a cancelled one says nothing. */
function lastRun(tasks: readonly AgentTask[] | undefined): AgentTask | null {
  let last: AgentTask | null = null;
  for (const task of tasks ?? []) {
    if (task.status !== "cancelled" && (!last || task.created_at > last.created_at)) last = task;
  }
  return last;
}

/** A failure that waits for an account to have quota again. */
const outOfQuota = (task: AgentTask) => failureClassOf(task.failure_reason ?? "") === "rate_limit";

/** A question and a choice are what is asked, whatever else happened. */
const ASKED = new Set<DecisionKind>(["answer", "decide"]);

export interface DecisionInput {
  /** The cards that ask the person something, in the order to take them. */
  asked: readonly PlanCard[];
  cards: readonly PlanCard[];
  tasksByIssue: ReadonlyMap<string, AgentTask[]>;
  /** The pull requests of the person's tasks. */
  pulls: readonly QueueEntry[];
  inbox: readonly InboxItem[];
  userId: string | null;
  /** The member who leads a project. */
  leadOf: (projectId: string) => string | null;
}

export function buildDecisions(input: DecisionInput): Decision[] {
  const failing = new Map(input.pulls.filter((entry) => !entry.working && checkState(entry.pr).state === "failed").map((entry) => [entry.issueId, entry]));
  const questions = new Map<string, InboxItem>();
  for (const item of input.inbox) {
    if (item.type === "agent_question" && !item.archived && item.issue_id && !questions.has(item.issue_id)) questions.set(item.issue_id, item);
  }
  const seen = new Set<string>();
  const out: Decision[] = [];

  const add = (card: PlanCard, ask: DecisionKind | null) => {
    const { issue } = card;
    if (seen.has(issue.id)) return;
    const tasks = input.tasksByIssue.get(issue.id);
    const working = tasks?.some(isRunning) ?? false;
    const last = lastRun(tasks);
    const failed = !working && last?.status === "failed" ? last : null;
    const pull = failing.get(issue.id) ?? null;
    let kind = ask;
    if (!kind || !ASKED.has(kind)) {
      if (failed) kind = outOfQuota(failed) ? "quota" : "failed";
      else if (pull) kind = "checks";
    }
    if (!kind) return;
    seen.add(issue.id);
    const agent = failed ?? last;
    out.push({
      key: `${issue.id}:${kind}`,
      kind,
      issueId: issue.id,
      card,
      task: failed ?? last,
      entry: kind === "checks" ? pull : null,
      notice: null,
      agentId: agent?.agent_id ?? (issue.assignee_type === "agent" ? issue.assignee_id : null),
      stopped: !working && (kind === "answer" || kind === "failed" || kind === "quota" || kind === "checks" || kind === "unblock"),
      since:
        kind === "answer" ? time(questions.get(issue.id)?.created_at) || time(issue.last_activity_at ?? issue.updated_at)
        : failed && (kind === "failed" || kind === "quota") ? time(failed.completed_at ?? failed.created_at)
        : kind === "checks" && pull ? pull.since
        : time(issue.last_activity_at ?? issue.updated_at),
    });
  };

  for (const card of input.asked) add(card, card.ask);

  // Stopped work of the person that the plan asks nothing about.
  const theirs = ({ issue }: PlanCard) =>
    input.userId !== null &&
    ((issue.creator_type === "member" && issue.creator_id === input.userId) ||
      (issue.assignee_type === "member" && issue.assignee_id === input.userId) ||
      (issue.project_id !== null && input.leadOf(issue.project_id) === input.userId));
  for (const card of input.cards) if (theirs(card)) add(card, null);

  for (const item of input.inbox) {
    if (item.archived || item.severity !== "action_required") continue;
    if (item.type === "agent_question" || item.type === "question_follow_up") continue;
    const key = item.issue_id ?? `${item.type}:${item.id}`;
    if (seen.has(key)) continue;
    // A failed run is said by the run itself, and gone once it went well.
    if (item.type === "task_failed" && item.issue_id) continue;
    seen.add(key);
    out.push({
      key: `${key}:notice`,
      kind: "notice",
      issueId: item.issue_id,
      card: input.cards.find(({ issue }) => issue.id === item.issue_id) ?? null,
      task: null,
      entry: null,
      notice: item,
      agentId: item.actor_type === "agent" ? item.actor_id : null,
      stopped: true,
      since: time(item.created_at),
    });
  }
  // Those that stop an agent first, each part in the order it came.
  return [...out.filter((d) => d.stopped), ...out.filter((d) => !d.stopped)];
}
