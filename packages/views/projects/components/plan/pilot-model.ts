// Everything that waits for the person, as one list: what the plan asks, the
// runs that failed or ran out of quota, the checks that failed, the questions
// of their discussions and the notices that ask for an action. One count, the
// length of this list.

import { failureClassOf } from "@multica/core/dashboard";
import { PROMOTION_KEY } from "@multica/core/projects/branches";
import type { PlanCard } from "@multica/core/projects/plan";
import type { AgentTask, ChatSession, InboxItem, IssuePullRequestSummary } from "@multica/core/types";
import { checkState, isRunning, type QueueEntry } from "../../../review-queue/queue-model";

export type DecisionKind = NonNullable<PlanCard["ask"]> | "failed" | "quota" | "checks" | "held" | "notice" | "chat";

/** The project a decision belongs to: the one of its task, else of its chat. */
export const decisionProject = (decision: Pick<Decision, "card" | "session">): string | null =>
  decision.card?.issue.project_id ?? decision.session?.project_id ?? null;

/** What a person is asked at a step of theirs: said with the step's own name. */
export const PERSON_STEPS: ReadonlySet<DecisionKind> = new Set(["approve", "review", "unblock", "work"]);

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
  /** The discussion whose question waits. */
  session: ChatSession | null;
  agentId: string | null;
  /** Nothing goes on until the person acts. */
  stopped: boolean;
  /** When it started to wait, in milliseconds. */
  since: number;
  /** The other tasks the same action settles: a release, or one pull request for several. */
  batch?: PlanCard[];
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

/**
 * The run that failed on a task nobody works on. `failures` is the server's own
 * answer, which forgets nothing; without it, the snapshot says what it can.
 */
function failedRun(issueId: string, tasks: readonly AgentTask[] | undefined, failures: ReadonlyMap<string, AgentTask> | null): AgentTask | null {
  if (tasks?.some(isRunning)) return null;
  const last = lastRun(tasks);
  if (!failures) return last?.status === "failed" ? last : null;
  const failed = failures.get(issueId) ?? null;
  // The snapshot can be ahead: a run that ended well since.
  return failed && !(last?.status === "completed" && last.created_at > failed.created_at) ? failed : null;
}

/** A failure that waits for an account to have quota again. */
const outOfQuota = (task: AgentTask) => failureClassOf(task.failure_reason ?? "") === "rate_limit";

/** The notice of a task that stands still: sent back once too often, or no model could run it. */
export const isHoldNotice = (item: InboxItem) =>
  item.type === "step_stalled" && (item.details?.reason === "returns_limit" || item.details?.reason === "no_model");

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
  /** The latest failed run of each open task; null when the server cannot say. */
  failures?: ReadonlyMap<string, AgentTask> | null;
  /** A task put aside waits for nothing. */
  isParked?: (status: string) => boolean;
  /** The discussions of the person. */
  chats?: readonly ChatSession[];
}

export function buildDecisions(input: DecisionInput): Decision[] {
  const failures = input.failures ?? null;
  const failing = new Map(input.pulls.filter((entry) => !entry.working && checkState(entry.pr).state === "failed").map((entry) => [entry.issueId, entry]));
  const questions = new Map<string, InboxItem>();
  for (const item of input.inbox) {
    if (item.type === "agent_question" && !item.archived && item.issue_id && !questions.has(item.issue_id)) questions.set(item.issue_id, item);
  }
  const held = new Map<string, InboxItem>();
  for (const item of input.inbox) {
    if (isHoldNotice(item) && !item.archived && item.issue_id && !held.has(item.issue_id)) held.set(item.issue_id, item);
  }
  const seen = new Set<string>();
  const out: Decision[] = [];

  // A held task is that before anything else: nothing moves until it is let go.
  const hold = (item: InboxItem) => {
    const issueId = item.issue_id!;
    seen.add(issueId);
    const card = input.cards.find(({ issue }) => issue.id === issueId) ?? null;
    out.push({
      key: `${issueId}:held`,
      kind: "held",
      issueId,
      card,
      task: null,
      entry: null,
      notice: item,
      session: null,
      agentId: card?.issue.assignee_type === "agent" ? card.issue.assignee_id : null,
      stopped: true,
      since: time(item.created_at),
    });
  };

  const add = (card: PlanCard, ask: DecisionKind | null) => {
    const { issue } = card;
    if (seen.has(issue.id)) return;
    const notice = held.get(issue.id);
    if (notice) return hold(notice);
    const tasks = input.tasksByIssue.get(issue.id);
    const working = tasks?.some(isRunning) ?? false;
    const failed = input.isParked?.(issue.status) ? null : failedRun(issue.id, tasks, failures);
    const last = failed ?? lastRun(tasks);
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
      task: last,
      entry: kind === "checks" ? pull : null,
      notice: null,
      session: null,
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
  // A failure nobody else would be told of: the person started that run, or the
  // task belongs to no member at all.
  const orphan = ({ issue }: PlanCard) => {
    const failed = failures?.get(issue.id);
    if (!failed) return false;
    if (failed.attribution?.originator?.id === input.userId) return true;
    return issue.creator_type !== "member" && issue.assignee_type !== "member" && !(issue.project_id && input.leadOf(issue.project_id));
  };
  for (const card of input.cards) if (theirs(card) || orphan(card)) add(card, null);

  for (const item of input.inbox) {
    if (item.archived || item.severity !== "action_required") continue;
    if (item.type === "agent_question" || item.type === "question_follow_up") continue;
    const key = item.issue_id ?? `${item.type}:${item.id}`;
    if (seen.has(key)) continue;
    // A failed run is said by the run itself, and gone once it went well.
    if (item.type === "task_failed" && item.issue_id) continue;
    if (item.issue_id && held.has(item.issue_id)) {
      hold(held.get(item.issue_id)!);
      continue;
    }
    seen.add(key);
    out.push({
      key: `${key}:notice`,
      kind: "notice",
      issueId: item.issue_id,
      card: input.cards.find(({ issue }) => issue.id === item.issue_id) ?? null,
      task: null,
      entry: null,
      notice: item,
      session: null,
      agentId: item.actor_type === "agent" ? item.actor_id : null,
      stopped: true,
      since: time(item.created_at),
    });
  }

  for (const session of input.chats ?? []) {
    if (!session.waits_for_you || session.status === "archived") continue;
    const asked = session.last_message?.created_at ?? session.updated_at;
    out.push({
      // The time names the question: the next one is a new decision.
      key: `chat:${session.id}:${asked}`,
      kind: "chat",
      issueId: null,
      card: null,
      task: null,
      entry: null,
      notice: null,
      session,
      agentId: session.agent_id,
      stopped: true,
      since: time(asked),
    });
  }

  // What is stopped first, failures before the rest and newest first; then
  // what waits, in the order it came.
  const broken = (d: Decision) => d.kind === "failed" || d.kind === "quota";
  const stopped = out.filter((d) => d.stopped);
  return [
    ...stopped.filter(broken).sort((a, b) => b.since - a.since),
    ...stopped.filter((d) => !broken(d)),
    ...out.filter((d) => !d.stopped),
  ];
}

/** What one merge or one release would settle, as the data says it; null for a decision of its own. */
function settledBy(decision: Decision, pullsByIssue: Readonly<Record<string, readonly IssuePullRequestSummary[]>>): string | null {
  const { card, kind } = decision;
  if (!card) return null;
  if (kind === "review" || kind === "checks") {
    const open = (pullsByIssue[card.issue.id] ?? [])
      .filter((pr) => pr.state === "open" || pr.state === "draft")
      .map((pr) => `${pr.repo_owner}/${pr.repo_name}#${pr.number}`.toLowerCase());
    if (open.length > 0) return `${kind} ${open.sort().join(" ")}`;
  }
  if (kind !== "review" && kind !== "approve" && kind !== "work") return null;
  const release = card.issue.metadata?.[PROMOTION_KEY];
  return typeof release === "string" && release ? `release ${release}` : null;
}

/**
 * Decisions one action settles are one decision: the task that has waited the
 * longest stands for them, where the first of them stood.
 */
export function batchDecisions(
  decisions: readonly Decision[],
  pullsByIssue: Readonly<Record<string, readonly IssuePullRequestSummary[]>>,
): Decision[] {
  const groups = new Map<string, Decision[]>();
  const order: (Decision | string)[] = [];
  for (const decision of decisions) {
    const key = settledBy(decision, pullsByIssue);
    const group = key ? groups.get(key) : undefined;
    if (group) group.push(decision);
    else {
      if (key) groups.set(key, [decision]);
      order.push(key ?? decision);
    }
  }
  return order.map((entry) => {
    if (typeof entry !== "string") return entry;
    const [first, ...rest] = [...groups.get(entry)!].sort((a, b) => a.since - b.since || a.card!.issue.number - b.card!.issue.number);
    return rest.length === 0 ? first! : { ...first!, batch: rest.map((d) => d.card!).sort((a, b) => a.issue.number - b.issue.number) };
  });
}
