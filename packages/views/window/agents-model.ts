// Which agents and discussions the side list shows. The order never follows
// activity: it is the person's own, else the alphabet. Activity only decides
// which agents are on screen when there are more than the person wants to see.

import type { ChatSession } from "@multica/core/types";
import type { BotBlock } from "../chat/components/bot-list/bot-list-model";

/** Discussions that ask for attention and get a row of their own under an agent. */
export const SHOWN_THREADS = 5;

export interface AgentSignals {
  /** The discussion on screen. */
  currentSessionId: string | null;
  /** Agents an unsent discussion on screen is addressed to. */
  currentAgentId: string | null;
  waitingAgents: ReadonlySet<string>;
  /** Discussions with an answer being written. */
  answering: ReadonlySet<string>;
  /** Per agent, the tasks it asked a question on that is still open. */
  questions: ReadonlyMap<string, ReadonlySet<string>>;
}

/** What an agent does on a task: a run in progress, or one waiting for an answer. */
export interface SideRun {
  issueId: string;
  waits: boolean;
}

export type AgentRank = "waiting" | "working" | "unread" | "quiet";

export interface SideAgentEntry {
  bot: BotBlock;
  rank: AgentRank;
  unread: number;
  current: boolean;
  runs: SideRun[];
  /** Discussions listed under it, the main one first, and how many more it has. */
  threads: ChatSession[];
  more: number;
}

const PRIORITY: Record<AgentRank, number> = { waiting: 0, working: 1, unread: 2, quiet: 3 };

const unreadCount = (session: ChatSession | null, current: string | null) =>
  !session || session.id === current ? 0 : (session.unread_count ?? (session.has_unread ? 1 : 0));

const sessionAt = (session: ChatSession) => Date.parse(session.last_message?.created_at ?? session.updated_at) || 0;

const QUIET_THREAD = 3;

/** A thread that asks for attention, and how much: the lower, the more. */
function threadRank(session: ChatSession, signals: AgentSignals): number {
  if (session.waits_for_you) return 0;
  if (signals.answering.has(session.id)) return 1;
  if (unreadCount(session, signals.currentSessionId) > 0) return 2;
  return QUIET_THREAD;
}

export function sideAgent(bot: BotBlock, signals: AgentSignals): SideAgentEntry {
  const own = bot.main ? [bot.main, ...bot.threads] : bot.threads;
  const current =
    signals.currentAgentId === bot.agent.id || own.some((session) => session.id === signals.currentSessionId);
  const unread = own.reduce((sum, session) => sum + unreadCount(session, signals.currentSessionId), 0);
  const working = bot.state.kind === "working" || own.some((session) => signals.answering.has(session.id));
  const asked = signals.questions.get(bot.agent.id) ?? new Set<string>();
  const asks = asked.size > 0 || signals.waitingAgents.has(bot.agent.id) || own.some((session) => session.waits_for_you);
  const rank: AgentRank = asks ? "waiting" : working ? "working" : unread > 0 ? "unread" : "quiet";

  const runs: SideRun[] = [
    ...[...asked].map((issueId) => ({ issueId, waits: true })),
    ...bot.cards
      .filter((card) => card.state === "running" && !asked.has(card.issueId))
      .map((card) => ({ issueId: card.issueId, waits: false })),
  ];

  // What is live, waiting or unread, and the one on screen: the row under the
  // pointer must not leave because it was just read. The last one is always
  // there: an agent that has discussions never looks as if it had none.
  const byAttention = (a: ChatSession, b: ChatSession) => threadRank(a, signals) - threadRank(b, signals) || sessionAt(b) - sessionAt(a);
  const wanted = own
    .filter((session) => threadRank(session, signals) < QUIET_THREAD || session.id === signals.currentSessionId)
    .sort(byAttention);
  const listed = new Set(wanted.slice(0, SHOWN_THREADS));
  const onScreen = wanted.find((session) => session.id === signals.currentSessionId);
  if (onScreen) listed.add(onScreen);
  const last = own.reduce<ChatSession | null>((best, s) => (best && sessionAt(best) >= sessionAt(s) ? best : s), null);
  if (last) listed.add(last);
  const threads = [...listed].sort((a, b) => Number(b === bot.main) - Number(a === bot.main) || byAttention(a, b));
  return { bot, rank, unread, current, runs, threads, more: own.length - threads.length };
}

/** The person's order first, then the alphabet for those they never placed. */
export function agentsInOrder<T extends { bot: BotBlock }>(entries: readonly T[], order: readonly string[]): T[] {
  const place = new Map(order.map((id, index) => [id, index]));
  return [...entries].sort(
    (a, b) =>
      (place.get(a.bot.agent.id) ?? order.length) - (place.get(b.bot.agent.id) ?? order.length) ||
      a.bot.agent.name.localeCompare(b.bot.agent.name) ||
      a.bot.agent.id.localeCompare(b.bot.agent.id),
  );
}

export interface SidePicks {
  pinned: Readonly<Record<string, true>>;
  limit: number;
}

/**
 * The ids on screen when not all fit: the pinned ones and the one on screen,
 * whatever the limit, then those that wait, work or have something unread, then the first of the
 * others. `ordered` is already in the order they are shown in.
 */
export function pickShown(ordered: readonly SideAgentEntry[], { pinned, limit }: SidePicks): Set<string> {
  const picked = new Set(ordered.filter((e) => e.current || pinned[e.bot.agent.id]).map((e) => e.bot.agent.id));
  for (const entry of [...ordered].sort((a, b) => PRIORITY[a.rank] - PRIORITY[b.rank])) {
    if (picked.size >= limit) break;
    picked.add(entry.bot.agent.id);
  }
  return picked;
}
