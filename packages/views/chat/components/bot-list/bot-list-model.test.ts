import { describe, expect, it } from "vitest";
import type { Agent, AgentTask, ChatSession, Issue } from "@multica/core/types";
import {
  buildBotBlocks,
  cardIssueIds,
  filterBotBlocks,
  mainChatOf,
  visibleThreads,
} from "./bot-list-model";

const agent = (id: string, name = id) => ({ id, name }) as unknown as Agent;
const session = (id: string, over: Partial<ChatSession> = {}) =>
  ({
    id,
    agent_id: "a",
    title: id,
    status: "active",
    pinned: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  }) as ChatSession;
const task = (id: string, over: Partial<AgentTask> = {}) =>
  ({
    id,
    agent_id: "a",
    issue_id: "",
    status: "running",
    created_at: "2026-01-01T00:00:00Z",
    started_at: null,
    completed_at: null,
    ...over,
  }) as AgentTask;
const blockedIssue = (n: number, over: Partial<Issue> = {}) =>
  ({
    id: `b${n}`,
    identifier: `ACME-${n}`,
    title: `Held ${n}`,
    status: "todo",
    blocked_count: 1,
    assignee_type: "agent",
    assignee_id: "a",
    ...over,
  }) as Issue;

function build(over: Partial<Parameters<typeof buildBotBlocks>[0]> = {}) {
  return buildBotBlocks({
    agents: [agent("a", "Alpha")],
    sessions: [],
    tasks: [],
    blockedIssues: [],
    labels: {},
    answeringSessionIds: new Set(),
    ...over,
  });
}
const only = (over: Parameters<typeof build>[0]) => build(over).bots[0]!;

describe("main chat", () => {
  it("is the oldest pinned chat that is not archived", () => {
    const sessions = [
      session("plain"),
      session("newer", { pinned: true, created_at: "2026-03-01T00:00:00Z" }),
      session("older", { pinned: true, created_at: "2026-02-01T00:00:00Z" }),
      session("gone", { pinned: true, status: "archived", created_at: "2025-01-01T00:00:00Z" }),
    ];
    expect(mainChatOf(sessions, "a")?.id).toBe("older");
    const bot = only({ sessions });
    expect(bot.main?.id).toBe("older");
    expect(bot.threads.map((s) => s.id).sort()).toEqual(["newer", "plain"]);
  });

  it("is missing while nothing is pinned", () => {
    expect(mainChatOf([session("plain")], "a")).toBeNull();
  });
});

describe("state line, first match wins", () => {
  const failed = task("f", {
    status: "failed",
    issue_id: "i1",
    completed_at: "2026-01-02T00:00:00Z",
  });
  const chat = { sessions: [session("s")], answeringSessionIds: new Set(["s"]) };

  it("goes from work, to waiting, to chat, to failure, to idle", () => {
    expect(
      only({
        ...chat,
        tasks: [task("r", { issue_id: "i1" }), task("q", { issue_id: "i2", status: "queued" }), failed],
        blockedIssues: [blockedIssue(1)],
      }).state,
    ).toEqual({ kind: "working", count: 1 });
    expect(
      only({
        ...chat,
        tasks: [task("q", { issue_id: "i2", status: "queued" }), failed],
        blockedIssues: [blockedIssue(1)],
      }).state,
    ).toEqual({ kind: "waiting", count: 2 });
    expect(only({ ...chat, tasks: [failed] }).state).toEqual({ kind: "answering" });
    expect(
      only({ tasks: [failed], labels: { i1: { identifier: "ACME-1", title: "One" } } }).state,
    ).toEqual({ kind: "failed", issueId: "i1", identifier: "ACME-1" });
    expect(only({ sessions: [session("s")] }).state).toEqual({ kind: "idle", threads: 1 });
  });

  it("forgets a failure once a later run ended well", () => {
    const later = task("ok", { status: "completed", completed_at: "2026-01-03T00:00:00Z" });
    expect(only({ tasks: [failed, later] }).state.kind).toBe("idle");
  });
});

describe("cards", () => {
  it("lists a card once, running before queued, and never a chat run", () => {
    const bot = only({
      tasks: [
        task("q", { issue_id: "i2", status: "queued" }),
        task("r", { issue_id: "i1" }),
        task("again", { issue_id: "i1", status: "queued" }),
        task("chat", { chat_session_id: "s" }),
        task("back", { issue_id: "i3", status: "deferred", wakeup_id: "w" }),
        task("deferred", { issue_id: "i4", status: "deferred" }),
      ],
    });
    expect(bot.cards.map((c) => [c.issueId, c.state])).toEqual([
      ["i1", "running"],
      ["i2", "queued"],
      ["i3", "queued"],
    ]);
  });

  it("holds the blocked cards apart, without the finished ones or those of others", () => {
    const bot = only({
      tasks: [task("r", { issue_id: "b1" })],
      blockedIssues: [
        blockedIssue(1),
        blockedIssue(2),
        blockedIssue(3, { status: "done" }),
        blockedIssue(4, { assignee_type: "member" }),
        blockedIssue(5, { assignee_id: "other" }),
      ],
    });
    expect(bot.blocked.map((c) => c.issueId)).toEqual(["b2"]);
  });

  it("asks only for the issues it shows", () => {
    expect(
      cardIssueIds([
        task("r", { issue_id: "i2" }),
        task("f", { issue_id: "i1", status: "failed" }),
        task("done", { issue_id: "i9", status: "completed" }),
        task("chat"),
      ]),
    ).toEqual(["i1", "i2"]);
  });
});

it("keeps the chats of bots out of reach, apart", () => {
  const { bots, others } = build({ sessions: [session("s", { agent_id: "gone" }), session("t")] });
  expect(bots).toHaveLength(1);
  expect(others.map((s) => s.id)).toEqual(["s"]);
});

describe("search", () => {
  const list = build({
    agents: [agent("a", "Alpha"), agent("b", "Beta")],
    sessions: [session("Fix the login"), session("Weekly notes")],
    tasks: [task("r", { issue_id: "i1" })],
    labels: { i1: { identifier: "ACME-17", title: "Comments" } },
    blockedIssues: [blockedIssue(2)],
  });

  it("keeps a bot whole when its name matches", () => {
    const { bots } = filterBotBlocks(list, "alp");
    expect(bots.map((b) => b.agent.id)).toEqual(["a"]);
    expect(bots[0]!.threads).toHaveLength(2);
  });

  it("keeps only the card found, with its bot", () => {
    const { bots } = filterBotBlocks(list, "acme-17");
    expect(bots.map((b) => b.agent.id)).toEqual(["a"]);
    expect(bots[0]!.cards).toHaveLength(1);
    expect(bots[0]!.threads).toHaveLength(0);
    expect(bots[0]!.blocked).toHaveLength(0);
  });

  it("finds a thread by its title", () => {
    expect(filterBotBlocks(list, "LOGIN").bots[0]!.threads.map((s) => s.id)).toEqual(["Fix the login"]);
  });
});

it("hides old threads but never the open one", () => {
  const threads = Array.from({ length: 9 }, (_, i) => session(`s${i}`));
  expect(visibleThreads(threads, "s8", false).map((s) => s.id)).toEqual([
    "s0", "s1", "s2", "s3", "s4", "s8",
  ]);
  expect(visibleThreads(threads, null, true)).toHaveLength(9);
  expect(visibleThreads(threads.slice(0, 6), null, false)).toHaveLength(6);
});
