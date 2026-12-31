// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Agent, ChatSession } from "@multica/core/types";
import type { BotBlock } from "../chat/components/bot-list/bot-list-model";
import { sideAgent, sideAgents, SHOWN_AGENTS, SHOWN_BUSY, SHOWN_THREADS, type AgentSignals } from "./agents-model";

const NOW = Date.parse("2026-01-10T12:00:00Z");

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
  ...extra,
});

describe("the agents of the side list", () => {
  it("come waiting, working, unread, then last opened", () => {
    const bots = [
      bot("old", { activityAt: NOW - 1000 }),
      bot("new", { activityAt: NOW - 10 }),
      bot("unread", { threads: [session("s", { unread_count: 2, has_unread: true })] }),
      bot("working", { state: { kind: "working", count: 1 } }),
      bot("waiting"),
    ];
    const { shown, idle } = sideAgents(bots, signals({ waitingAgents: new Set(["waiting"]) }), NOW);
    expect(shown.map((entry) => entry.bot.agent.id)).toEqual(["waiting", "working", "unread", "new", "old"]);
    expect(idle).toEqual([]);
  });

  it("keep a screenful when many ask at once, and always the one on screen", () => {
    const busy = Array.from({ length: 60 }, (_, index) =>
      bot(`b${index}`, { activityAt: NOW - index, threads: [session(`s${index}`, { waits_for_you: true })] }),
    );
    const { shown, idle } = sideAgents(busy, signals({ currentAgentId: "b59" }), NOW);
    expect(shown.map((entry) => entry.bot.agent.id)).toEqual([...busy.slice(0, SHOWN_BUSY).map((one) => one.agent.id), "b59"]);
    expect(shown.length + idle.length).toBe(60);
    expect(idle.every((entry) => entry.rank === "waiting")).toBe(true);
  });

  it("put a discussion that waits for the person first", () => {
    const entry = sideAgent(
      bot("a", {
        threads: [session("unread", { unread_count: 1, has_unread: true }), session("asks", { waits_for_you: true })],
      }),
      signals(),
    );
    expect(entry.rank).toBe("waiting");
    expect(entry.threads.map((thread) => thread.id)).toEqual(["asks", "unread"]);
  });

  it("fold the quiet ones past a handful, and bring one back when it needs the person", () => {
    const quiet = Array.from({ length: 60 }, (_, index) => bot(`q${index}`));
    const folded = sideAgents(quiet, signals(), NOW);
    expect(folded.shown.length).toBeLessThanOrEqual(SHOWN_AGENTS);
    expect(folded.shown.length + folded.idle.length).toBe(60);
    const woken = sideAgents(quiet, signals({ waitingAgents: new Set(["q42"]) }), NOW);
    expect(woken.shown[0]!.bot.agent.id).toBe("q42");
  });

  it("list the discussions of the one being talked to, and of the others only what asks", () => {
    const threads = [
      ...Array.from({ length: 300 }, (_, index) => session(`t${index}`)),
      session("fresh", { unread_count: 2, has_unread: true }),
    ];
    const away = sideAgent(bot("a", { threads }), signals());
    expect(away.threads.map((thread) => thread.id)).toEqual(["fresh"]);
    expect(away.more).toBe(300);

    const open = sideAgent(bot("a", { threads }), signals({ currentSessionId: "t299" }));
    expect(open.threads).toHaveLength(SHOWN_THREADS);
    expect(open.threads.map((thread) => thread.id)).toContain("t299");
    expect(open.more).toBe(301 - SHOWN_THREADS);
  });
});
