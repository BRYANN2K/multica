/**
 * Who a task's chat talks to, and what that one is doing. A comment wakes the
 * assignee on the server; where a person holds the step it wakes nobody, so the
 * chat names the last agent who worked on the task.
 */
import { isDeletedComment } from "@multica/core/issues/comment-deletion";
import { parseMentions } from "@multica/core/issues/comment-trigger-outcomes";
import { isHeldRun } from "@multica/core/run-verification";
import type { Agent, AgentTask, Issue, IssueWorkflowStep, Squad, TimelineEntry } from "@multica/core/types";

export interface Actor {
  type: string;
  id: string;
}

export interface ChatTarget {
  type: "agent" | "squad";
  id: string;
  /** False for one that is archived, deleted or has no machine: nothing can wake it. */
  usable: boolean;
  /** The server would not wake it by itself, so the message has to name it. */
  mention: boolean;
}

export type ChatState = "held" | "asking" | "working" | "queued" | "yours" | "theirs" | "resting";

export interface ChatStanding {
  holder: Actor | null;
  target: ChatTarget | null;
  state: ChatState;
  /** The step waits for the person reading. */
  mine: boolean;
}

export interface StandingInput {
  issue: Pick<Issue, "assignee_type" | "assignee_id">;
  step: IssueWorkflowStep | null;
  /** The task is done, cancelled or still in the backlog: no step waits. */
  idle: boolean;
  timeline: readonly TimelineEntry[];
  tasks: readonly AgentTask[];
  agents: readonly Agent[];
  squads: readonly Squad[];
  userId: string | null;
  guest: boolean;
  /** An agent's question still waits for an answer. */
  asking: boolean;
  /** The workflow stopped the task after too many returns. */
  held: boolean;
}

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0) || 0;

/** The agent who last worked on the task: its latest started run, else its latest comment. */
export function lastAgent(tasks: readonly AgentTask[], timeline: readonly TimelineEntry[]): string | null {
  let latest: { id: string; at: number } | null = null;
  const take = (id: string, at: number) => {
    if (id && (!latest || at > latest.at)) latest = { id, at };
  };
  for (const task of tasks) {
    if (task.kind !== "quick_create" && task.started_at) take(task.agent_id, time(task.started_at));
  }
  for (const entry of timeline) {
    if (entry.type === "comment" && entry.actor_type === "agent" && !isDeletedComment(entry)) take(entry.actor_id, time(entry.created_at));
  }
  return (latest as { id: string; at: number } | null)?.id ?? null;
}

/** As the plan counts it: the person's own step, or theirs by the workflow while an agent keeps the task. */
export function waitsFor(
  issue: Pick<Issue, "assignee_type" | "assignee_id">,
  step: IssueWorkflowStep | null,
  userId: string | null,
): boolean {
  if (!userId) return false;
  const stepIsTheirs = step?.handler.type === "member" && step.handler.id === userId;
  if (!issue.assignee_type || !issue.assignee_id) return !!stepIsTheirs;
  return issue.assignee_type === "member" ? issue.assignee_id === userId : issue.assignee_type === "agent" && !!stepIsTheirs;
}

export function chatStanding(input: StandingInput): ChatStanding {
  const { issue, step, idle, timeline, tasks, agents, squads, userId, guest, asking, held } = input;
  const holder: Actor | null =
    issue.assignee_type && issue.assignee_id
      ? { type: issue.assignee_type, id: issue.assignee_id }
      : step?.handler.type === "member" && step.handler.id
        ? { type: "member", id: step.handler.id }
        : null;

  const usableAgent = (id: string) => agents.some((agent) => agent.id === id && !agent.archived_at && !!agent.runtime_id);
  let target: ChatTarget | null = null;
  if (holder?.type === "agent") target = { type: "agent", id: holder.id, usable: usableAgent(holder.id), mention: false };
  else if (holder?.type === "squad") {
    target = { type: "squad", id: holder.id, usable: squads.some((squad) => squad.id === holder.id && !squad.archived_at), mention: false };
  } else {
    const last = lastAgent(tasks, timeline);
    if (last) target = { type: "agent", id: last, usable: usableAgent(last), mention: true };
  }

  const mine = !guest && !idle && waitsFor(issue, step, userId);
  const state: ChatState = held || tasks.some(isHeldRun)
    ? "held"
    : asking && !guest
      ? "asking"
      : tasks.some((task) => task.status === "running")
        ? "working"
        : tasks.some((task) => ["queued", "dispatched", "waiting_local_directory"].includes(task.status))
          ? "queued"
          : mine
            ? "yours"
            : !idle && holder?.type === "member"
              ? "theirs"
              : "resting";
  return { holder, target, state, mine };
}

/**
 * Names the recipient in a message that names nobody. One that already mentions
 * someone keeps its own routing, as anywhere else in the app.
 */
export function addressTo(content: string, mention: string): string {
  return parseMentions(content).some(({ type }) => type !== "issue") ? content : `${mention} ${content}`;
}
