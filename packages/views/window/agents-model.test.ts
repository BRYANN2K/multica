// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Agent, ChatSession } from "@multica/core/types";
import type { BotBlock } from "../chat/components/bot-list/bot-list-model";
import { agentsInOrder, pickShown, sideAgent, SHOWN_THREADS, type AgentSignals } from "./agents-model";

const session = (id: string, extra: Partial<ChatSession> = {}): ChatSession => ({
  id,
  workspace_id: "ws",
  agent_id: "a",
  creator_id: "me",
  title: id,
  status: "active",
  has_unread: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});

const bot = (id: string, extra: Partial<BotBlock> = {}): BotBlock => ({
  agent: { id, name: id } as Agent,
  main: null,
  threads: [],
  cards: [],
  blocked: [],
  state: { kind: "idle", threads: 0 },
  activityAt: null,
  ...extra,
});

const signals = (extra: Partial<AgentSignals> = {}): AgentSignals => ({
  currentSessionId: null,
  currentAgentId: null,
  waitingAgents: new Set(),
  answering: new Set(),
  questions: new Map(),
  ...extra,
});

const entries = (bots: BotBlock[], over: Partial<AgentSignals> = {}) => bots.map((one) => sideAgent(one, signals(over)));
const ids = (list: { bot: BotBlock }[]) => list.map((entry) => entry.bot.agent.id);

describe("the agents of the side list", () => {
  it("keep the person's order, then the alphabet, whatever they do", () => {
    const list = entries(
      [bot("d", { state: { kind: "working", count: 1 } }), bot("b"), bot("c", { activityAt: 99 }), bot("a")],
      { waitingAgents: new Set(["d"]) },
    );
    expect(ids(agentsInOrder(list, []))).toEqual(["a", "b", "c", "d"]);
    expect(ids(agentsInOrder(list, ["c", "gone", "a"]))).toEqual(["c", "a", "b", "d"]);
  });

  it("choose those that wait, work or have unread first, and show them in the fixed order", () => {
    const list = agentsInOrder(
      entries(
        [
          bot("a"),
          bot("b"),
          bot("c", { threads: [session("s", { unread_count: 2, has_unread: true })] }),
          bot("d", { state: { kind: "working", count: 1 } }),
          bot("e"),
        ],
        { waitingAgents: new Set(["e"]) },
      ),
      [],
    );
    expect([...pickShown(list, { pinned: {}, limit: 4 })].sort()).toEqual(["a", "c", "d", "e"]);
    expect(ids(list.filter((entry) => pickShown(list, { pinned: {}, limit: 3 }).has(entry.bot.agent.id)))).toEqual(["c", "d", "e"]);
  });

  it("always show the pinned ones and the one on screen, past the limit", () => {
    const list = entries(
      Array.from({ length: 60 }, (_, i) => bot(`q${String(i).padStart(2, "0")}`)),
      { currentAgentId: "q59" },
    );
    const shown = pickShown(list, { pinned: { q40: true, q41: true }, limit: 2 });
    expect([...shown].sort()).toEqual(["q40", "q41", "q59"]);
    expect(pickShown(list, { pinned: {}, limit: 6 }).size).toBe(6);
  });

  const at = (day: number) => `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`;
  const card = (issueId: string) => ({ issueId, identifier: null, title: null, state: "running" as const });
  const listed = (entry: ReturnType<typeof sideAgent>) => entry.threads.map((thread) => thread.id);

  it("list under an agent what is live, waits or is unread and the last one, and count the others", () => {
    const threads = [
      ...Array.from({ length: 300 }, (_, i) => session(`t${i}`)),
      session("last", { updated_at: at(9) }),
      session("fresh", { unread_count: 2, has_unread: true }),
      session("asks", { waits_for_you: true }),
    ];
    const away = sideAgent(bot("a", { threads }), signals());
    expect(away.rank).toBe("waiting");
    expect(listed(away)).toEqual(["asks", "fresh", "last"]);
    expect(away.more).toBe(300);

    const open = sideAgent(bot("a", { threads }), signals({ currentSessionId: "t299" }));
    expect(listed(open)).toEqual(["asks", "fresh", "last", "t299"]);
    expect(open.more).toBe(299);
    expect(sideAgent(bot("a", { threads: Array.from({ length: 40 }, (_, i) => session(`u${i}`, { unread_count: 1, has_unread: true })) }), signals()).threads.length).toBeLessThanOrEqual(SHOWN_THREADS + 1);
  });

  it("show a run in progress under an agent that has no discussion", () => {
    const entry = sideAgent(bot("a", { cards: [card("i1")], state: { kind: "working", count: 1 } }), signals());
    expect(entry.runs).toEqual([{ issueId: "i1", waits: false }]);
    expect(entry.threads).toEqual([]);
    expect(entry.more).toBe(0);
  });

  it("keep the last discussion beside a run, even quiet and read", () => {
    const threads = [session("old", { updated_at: at(2) }), session("recent", { updated_at: at(5) })];
    const entry = sideAgent(bot("a", { threads, cards: [card("i1")] }), signals());
    expect(entry.runs).toHaveLength(1);
    expect(listed(entry)).toEqual(["recent"]);
    expect(entry.more).toBe(1);
  });

  it("show the main discussion when it is the only one, and first when others are listed", () => {
    const main = session("main", { pinned: true, updated_at: at(1) });
    expect(listed(sideAgent(bot("a", { main }), signals()))).toEqual(["main"]);
    const threads = [session("unread", { unread_count: 1, has_unread: true })];
    const current = signals({ currentSessionId: "main" });
    expect(listed(sideAgent(bot("a", { main, threads }), current))).toEqual(["main", "unread"]);
  });

  it("show each of two runs, and first the one that waits for an answer", () => {
    const entry = sideAgent(
      bot("a", { cards: [card("i1"), card("i2")] }),
      signals({ questions: new Map([["a", new Set(["i2"])]]) }),
    );
    expect(entry.rank).toBe("waiting");
    expect(entry.runs).toEqual([{ issueId: "i2", waits: true }, { issueId: "i1", waits: false }]);
  });

  it("say nothing under an agent with nothing at all", () => {
    const entry = sideAgent(bot("a"), signals());
    expect([entry.runs, entry.threads, entry.more]).toEqual([[], [], 0]);
  });
});
