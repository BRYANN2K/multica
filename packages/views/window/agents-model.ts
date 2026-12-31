// Which agents and discussions the side list shows, and in what order: what
// waits for the person first, then what is at work, then what was not read,
// then what was opened last. The rest folds, and is never lost.

import type { ChatSession } from "@multica/core/types";
import type { BotBlock } from "../chat/components/bot-list/bot-list-model";

/** Discussions under an open agent before the others fold into one row. */
export const SHOWN_THREADS = 5;
/** Agents on screen before the quiet ones fold. */
export const SHOWN_AGENTS = 7;
/** Agents on screen at most when many ask for attention at once. */
export const SHOWN_BUSY = 12;
/** Folded agents listed before "show all". */
export const SHOWN_IDLE = 5;
/** A quiet agent talked to this recently is still shown. */
export const RECENT_MS = 48 * 60 * 60_000;

export interface AgentSignals {
  /** The discussion on screen. */
  currentSessionId: string | null;
  /** Agents an unsent discussion on screen is addressed to. */
  currentAgentId: string | null;
  waitingAgents: ReadonlySet<string>;
  /** Discussions with an answer being written. */
  answering: ReadonlySet<string>;
}

export type AgentRank = "waiting" | "working" | "unread" | "quiet";

export interface SideAgentEntry {
  bot: BotBlock;
  rank: AgentRank;
  unread: number;
  current: boolean;
  /** Threads listed under it, and how many more it has. */
  threads: ChatSession[];
  more: number;
}

const ORDER: Record<AgentRank, number> = { waiting: 0, working: 1, unread: 2, quiet: 3 };

const unreadCount = (session: ChatSession | null, current: string | null) =>
  !session || session.id === current ? 0 : (session.unread_count ?? (session.has_unread ? 1 : 0));

const at = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);
const sessionAt = (session: ChatSession) => at(session.last_message?.created_at ?? session.updated_at);

const QUIET_THREAD = 3;

/** A thread that asks for attention, and how much: the lower, the more. */
function threadRank(session: ChatSession, signals: AgentSignals): number {
  if (session.waits_for_you) return 0;
  if (signals.answering.has(session.id)) return 1;
  if (unreadCount(session, signals.currentSessionId) > 0) return 2;
  return 3;
}

export function sideAgent(bot: BotBlock, signals: AgentSignals): SideAgentEntry {
  const own = bot.main ? [bot.main, ...bot.threads] : bot.threads;
  const current =
    signals.currentAgentId === bot.agent.id || own.some((session) => session.id === signals.currentSessionId);
  const unread = own.reduce((sum, session) => sum + unreadCount(session, signals.currentSessionId), 0);
  const working =
    bot.state.kind === "working" || own.some((session) => signals.answering.has(session.id));
  const asks = signals.waitingAgents.has(bot.agent.id) || own.some((session) => session.waits_for_you);
  const rank: AgentRank = asks
    ? "waiting"
    : working
      ? "working"
      : unread > 0
        ? "unread"
        : "quiet";

  const sorted = [...bot.threads].sort(
    (a, b) => threadRank(a, signals) - threadRank(b, signals) || sessionAt(b) - sessionAt(a),
  );
  // An agent one is talking to shows its discussions; another only those that ask for attention.
  const wanted = sorted.filter(
    (session) => current || threadRank(session, signals) < QUIET_THREAD || session.id === signals.currentSessionId,
  );
  const threads = wanted.slice(0, SHOWN_THREADS);
  const onScreen = wanted.find((session) => session.id === signals.currentSessionId);
  if (onScreen && !threads.includes(onScreen)) threads[threads.length - 1] = onScreen;
  return { bot, rank, unread, current, threads, more: threads.length > 0 ? bot.threads.length - threads.length : 0 };
}

export interface SideAgents {
  shown: SideAgentEntry[];
  /** The others, folded behind one row: the quiet ones, and past a screenful the rest. */
  idle: SideAgentEntry[];
}

export function sideAgents(bots: readonly BotBlock[], signals: AgentSignals, now: number): SideAgents {
  const entries = bots
    .map((bot) => sideAgent(bot, signals))
    .sort(
      (a, b) =>
        ORDER[a.rank] - ORDER[b.rank] ||
        (b.bot.activityAt ?? 0) - (a.bot.activityAt ?? 0) ||
        a.bot.agent.name.localeCompare(b.bot.agent.name),
    );
  // A handful is not worth folding.
  if (entries.length <= SHOWN_AGENTS) return { shown: entries, idle: [] };
  const shown: SideAgentEntry[] = [];
  const idle: SideAgentEntry[] = [];
  for (const entry of entries) {
    const keeps =
      entry.current ||
      (entry.rank !== "quiet"
        ? shown.length < SHOWN_BUSY
        : shown.length < SHOWN_AGENTS && now - (entry.bot.activityAt ?? 0) < RECENT_MS);
    (keeps ? shown : idle).push(entry);
  }
  // Never a list of nothing but the fold.
  if (shown.length === 0) return { shown: idle.slice(0, SHOWN_IDLE), idle: idle.slice(SHOWN_IDLE) };
  return { shown, idle };
}
