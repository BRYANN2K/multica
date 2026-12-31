// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildQueue, nextAfter } from "./queue-model";

const ME = "me";

const card = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    ask: null,
    issue: {
      id,
      identifier: id.toUpperCase(),
      title: id,
      project_id: null,
      creator_type: "member",
      creator_id: ME,
      assignee_type: null,
      assignee_id: null,
      updated_at: "2026-01-01T00:00:00Z",
      ...extra,
    },
  }) as never;

const summary = (id: string, state = "open") => ({ id, state, repo_owner: "acme", repo_name: "shop", number: 1 }) as never;
const pull = (id: string, openedAt: string, extra: Record<string, unknown> = {}) =>
  ({ id, state: "open", pr_created_at: openedAt, ...extra }) as never;

const queueOf = (cards: never[], pulls: Record<string, never[]>, summaries: Record<string, never[]>, tasks: Record<string, never[]> = {}) =>
  buildQueue({
    cards,
    summaries,
    pulls: new Map(Object.entries(pulls)),
    tasksByIssue: new Map(Object.entries(tasks)),
    userId: ME,
  });

describe("review queue", () => {
  const cards = [card("new"), card("old"), card("busy"), card("checking"), card("theirs", { creator_id: "someone" }), card("done")];
  const summaries = {
    new: [summary("p-new")],
    old: [summary("p-old")],
    busy: [summary("p-busy")],
    checking: [summary("p-checking")],
    theirs: [summary("p-theirs")],
    done: [summary("p-done", "merged")],
  };
  const pulls = {
    new: [pull("p-new", "2026-01-03T00:00:00Z")],
    old: [pull("p-old", "2026-01-01T00:00:00Z")],
    busy: [pull("p-busy", "2026-01-01T00:00:00Z")],
    checking: [pull("p-checking", "2026-01-02T00:00:00Z", { checks_running: 1 })],
  };
  const tasks = { busy: [{ agent_id: "a1", status: "running", created_at: "2026-01-01T00:00:00Z" } as never] };

  it("lists the person's open pull requests, the one that waited longest first", () => {
    const queue = queueOf(cards, pulls, summaries, tasks);
    expect(queue.waiting.map((e) => e.issueId)).toEqual(["old", "new"]);
    expect(queue.soon.map((e) => e.issueId)).toEqual(["busy", "checking"]);
  });

  it("offers the next in line after a verdict, else the first that waits, else nothing", () => {
    const queue = queueOf(cards, pulls, summaries, tasks);
    const [first, last] = queue.waiting;
    expect(nextAfter(queue, first!.key)?.issueId).toBe("new");
    expect(nextAfter(queue, last!.key)?.issueId).toBe("old");
    expect(nextAfter({ waiting: [first!], soon: [] }, first!.key)).toBeNull();
  });
});
