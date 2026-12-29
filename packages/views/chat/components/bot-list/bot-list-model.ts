import type { Agent, AgentTask, ChatSession, Issue } from "@multica/core/types";
import { isIssueWaiting } from "../../../issues/utils/waiting";
import { matchesPinyin } from "../../../editor/extensions/pinyin-match";

/** What a card row needs; `identifier` and `title` are null until its detail loads. */
export interface BotCard {
  issueId: string;
  identifier: string | null;
  title: string | null;
  state: "running" | "queued" | "blocked";
}

export type BotState =
  | { kind: "working"; count: number }
  | { kind: "waiting"; count: number }
  | { kind: "answering" }
  /** `issueId` is null when the run that failed was not about a card. */
  | { kind: "failed"; issueId: string | null; identifier: string | null }
  | { kind: "idle"; threads: number };

export interface BotBlock {
  agent: Agent;
  /** The bot's pinned chat. Null until its first message is sent. */
  main: ChatSession | null;
  threads: ChatSession[];
  /** Running first, then queued. */
  cards: BotCard[];
  blocked: BotCard[];
  state: BotState;
  /** Latest thing the bot did or was told, in ms. Null when it never did. */
  activityAt: number | null;
}

export type CardLabel = Pick<Issue, "identifier" | "title">;

const QUEUED: ReadonlySet<AgentTask["status"]> = new Set([
  "queued",
  "dispatched",
  "waiting_local_directory",
]);

function time(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

function sessionTime(session: ChatSession): number {
  return time(session.last_message?.created_at ?? session.updated_at);
}

function taskTime(task: AgentTask): number {
  return Math.max(time(task.completed_at), time(task.started_at), time(task.created_at));
}

/** A bot's main chat is its pinned one; the oldest wins when several are pinned. */
export function mainChatOf(sessions: readonly ChatSession[], agentId: string): ChatSession | null {
  let main: ChatSession | null = null;
  for (const session of sessions) {
    if (session.agent_id !== agentId || !session.pinned || session.status === "archived") continue;
    if (!main || time(session.created_at) < time(main.created_at)) main = session;
  }
  return main;
}

function isQueued(task: AgentTask): boolean {
  // A deferred task is only a card's when a scheduled return holds it.
  return QUEUED.has(task.status) || (task.status === "deferred" && !!task.wakeup_id);
}

/** Issues whose identifier and title the list shows. */
export function cardIssueIds(tasks: readonly AgentTask[]): string[] {
  const ids = new Set<string>();
  const lastByAgent = new Map<string, AgentTask>();
  for (const task of tasks) {
    if (!task.issue_id) continue;
    if (task.status === "running" || isQueued(task)) ids.add(task.issue_id);
    else if (task.status === "failed") lastByAgent.set(task.agent_id, task);
  }
  for (const task of lastByAgent.values()) ids.add(task.issue_id);
  return [...ids].sort();
}

function groupBy<T>(items: readonly T[], key: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    if (!id) continue;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function buildBotBlocks({
  agents,
  sessions,
  tasks,
  blockedIssues,
  labels,
  answeringSessionIds,
}: {
  /** The bots the member can talk to, in display order. */
  agents: readonly Agent[];
  sessions: readonly ChatSession[];
  tasks: readonly AgentTask[];
  blockedIssues: readonly Issue[];
  labels: Readonly<Record<string, CardLabel>>;
  answeringSessionIds: ReadonlySet<string>;
}): { bots: BotBlock[]; others: ChatSession[] } {
  const open = sessions
    .filter((session) => session.status !== "archived")
    .sort((a, b) => sessionTime(b) - sessionTime(a));
  const sessionsByAgent = groupBy(open, (session) => session.agent_id);
  const tasksByAgent = groupBy(tasks, (task) => task.agent_id);
  const blockedByAgent = groupBy(blockedIssues, (issue) =>
    issue.assignee_type === "agent" && isIssueWaiting(issue) ? issue.assignee_id : null,
  );

  const bots = agents.map((agent): BotBlock => {
    const own = sessionsByAgent.get(agent.id) ?? [];
    const main = mainChatOf(own, agent.id);
    const threads = own.filter((session) => session !== main);
    const ownTasks = tasksByAgent.get(agent.id) ?? [];

    const card = (issueId: string, state: BotCard["state"]): BotCard => {
      const label = labels[issueId];
      return { issueId, state, identifier: label?.identifier ?? null, title: label?.title ?? null };
    };
    const byStart = [...ownTasks].sort((a, b) => time(a.created_at) - time(b.created_at));
    const running = new Set(
      byStart.filter((task) => task.issue_id && task.status === "running").map((task) => task.issue_id),
    );
    const queued = new Set(
      byStart
        .filter((task) => task.issue_id && isQueued(task) && !running.has(task.issue_id))
        .map((task) => task.issue_id),
    );
    const blocked = (blockedByAgent.get(agent.id) ?? [])
      .filter((issue) => !running.has(issue.id) && !queued.has(issue.id))
      .map(
        (issue): BotCard => ({
          issueId: issue.id,
          identifier: issue.identifier,
          title: issue.title,
          state: "blocked",
        }),
      );

    const lastEnded = ownTasks
      .filter((task) => ["completed", "failed", "cancelled"].includes(task.status))
      .sort((a, b) => taskTime(b) - taskTime(a))[0];

    let state: BotState;
    if (running.size > 0) state = { kind: "working", count: running.size };
    else if (queued.size + blocked.length > 0) {
      state = { kind: "waiting", count: queued.size + blocked.length };
    } else if (own.some((session) => answeringSessionIds.has(session.id))) {
      state = { kind: "answering" };
    } else if (lastEnded?.status === "failed") {
      const issueId = lastEnded.issue_id || null;
      state = {
        kind: "failed",
        issueId,
        identifier: (issueId && labels[issueId]?.identifier) || null,
      };
    } else state = { kind: "idle", threads: threads.length };

    // An empty session's timestamp is still a moment the member touched it.
    const activityAt = Math.max(0, ...own.map(sessionTime), ...ownTasks.map(taskTime));

    return {
      agent,
      main,
      threads,
      cards: [
        ...[...running].map((id) => card(id, "running")),
        ...[...queued].map((id) => card(id, "queued")),
      ],
      blocked,
      state,
      activityAt: activityAt || null,
    };
  });

  const talkable = new Set(agents.map((agent) => agent.id));
  return { bots, others: open.filter((session) => !talkable.has(session.agent_id)) };
}

function matches(text: string | null | undefined, query: string): boolean {
  return !!text && (text.toLowerCase().includes(query) || matchesPinyin(text, query));
}

/**
 * Narrow the list to a search. A bot whose name matches keeps everything under
 * it; otherwise only the matching threads and cards stay, and the bot with them.
 */
export function filterBotBlocks(
  { bots, others }: { bots: BotBlock[]; others: ChatSession[] },
  search: string,
): { bots: BotBlock[]; others: ChatSession[] } {
  const query = search.trim().toLowerCase();
  if (!query) return { bots, others };
  const cardMatches = (card: BotCard) => matches(card.identifier, query) || matches(card.title, query);
  return {
    bots: bots.flatMap((bot) => {
      if (matches(bot.agent.name, query)) return [bot];
      const threads = bot.threads.filter((session) => matches(session.title, query));
      const cards = bot.cards.filter(cardMatches);
      const blocked = bot.blocked.filter(cardMatches);
      const kept = threads.length + cards.length + blocked.length > 0 || matches(bot.main?.title, query);
      return kept ? [{ ...bot, threads, cards, blocked }] : [];
    }),
    others: others.filter((session) => matches(session.title, query)),
  };
}

export const VISIBLE_THREADS = 5;

/** The first threads of a bot, plus the open one wherever it stands. */
export function visibleThreads(
  threads: readonly ChatSession[],
  activeSessionId: string | null,
  showAll: boolean,
): ChatSession[] {
  // One hidden row would take the same place as the row that hides it.
  if (showAll || threads.length <= VISIBLE_THREADS + 1) return [...threads];
  return threads.filter((session, index) => index < VISIBLE_THREADS || session.id === activeSessionId);
}

export function unreadOf(session: ChatSession | null, activeSessionId: string | null): number {
  return !session || session.id === activeSessionId ? 0 : (session.unread_count ?? 0);
}
