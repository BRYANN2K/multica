// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "../api/client";
import type { AutomationRun } from "../types/automation";
import { automationKeys, automationOutcome } from "./watch";
import { autopilotKeys } from "./queries";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const run = (over: Partial<AutomationRun> = {}): AutomationRun => ({
  id: "r1",
  status: "completed",
  source: "schedule",
  triggered_at: "2027-01-01T06:00:00Z",
  completed_at: "2027-01-01T06:10:00Z",
  failure_reason: null,
  reason_code: null,
  draft: false,
  headline: "",
  findings: null,
  tasks: [],
  ...over,
});
const found = (over: object) => ({ reported: 0, opened: 0, added: 0, over_cap: [], problem: "", ...over });
const outcome = (over: Partial<AutomationRun>, mode = "findings") => automationOutcome(run(over), mode, NOW);

describe("what a run came to", () => {
  it("is nothing only for a run that ended and looked", () => {
    expect(outcome({ findings: found({}) })).toEqual({ kind: "nothing" });
    expect(outcome({ status: "failed", findings: found({}) })).toEqual({ kind: "failed" });
    expect(outcome({ status: "skipped", findings: found({}) })).toEqual({ kind: "skipped" });
    expect(outcome({ status: "exploded", findings: found({}) })).toEqual({ kind: "unknown" });
    expect(outcome({ findings: null })).toEqual({ kind: "done" });
    expect(automationOutcome(null, "findings", NOW)).toEqual({ kind: "never" });
  });

  it("waits for what was reported to be dealt with", () => {
    expect(outcome({ completed_at: "2027-01-01T11:58:00Z" })).toEqual({ kind: "running" });
    expect(outcome({ completed_at: "2027-01-01T11:58:00Z" }, "run_only")).toEqual({ kind: "done" });
  });

  it("counts the tasks, then the completed ones, then what the limit left out", () => {
    expect(outcome({ findings: found({ reported: 4, opened: 2, added: 1 }) })).toEqual({ kind: "tasks", count: 2 });
    expect(outcome({ findings: found({ reported: 1, added: 1 }) })).toEqual({ kind: "updated", count: 1 });
    expect(outcome({ findings: found({ reported: 1 }) })).toEqual({ kind: "over" });
  });
});

it("is read again by every event on autopilots", () => {
  const all = autopilotKeys.all("ws");
  for (const key of [automationKeys.list("ws"), automationKeys.watch("ws", "a"), automationKeys.road("ws", "a")]) {
    expect(key.slice(0, all.length)).toEqual(all);
  }
});

describe("the answers of other servers", () => {
  const client = new ApiClient("https://api.example.com");
  const answer = (body: unknown, status = 200) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })),
    );
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the rows it can read, and a run with a broken summary never reads as nothing found", async () => {
    answer({
      policy: { cap: "many", urgent_from: "blocker" },
      runs: [{ id: "r1", status: "completed", findings: { opened: "x" } }, { status: "completed" }, 7, { id: "r2", status: 4, tasks: "none" }],
    });
    const watch = await client.getAutomationWatch("ws", "a");
    expect(watch.policy).toMatchObject({ cap: 3, urgent_from: "blocker", update_open: true });
    expect(watch.runs.map((r) => automationOutcome(r, "", NOW).kind)).toEqual(["done", "unknown"]);
  });

  it.each([null, [], "x", 3, { steps: {}, lanes: [{ name: "No key" }], problem: 9 }])("reads a road out of %j", async (body) => {
    answer(JSON.stringify(body));
    expect(await client.getAutomationRoad("ws", "a")).toMatchObject({ steps: [], lanes: [], problem: "", can_allow: false });
  });

  it("knows an older server by its answer", async () => {
    answer({ error: "invalid autopilot id" }, 400);
    expect(await client.listAutomationWatch("ws")).toMatchObject({ supported: false, items: [] });
    answer("404 page not found", 404);
    expect(await client.getAutomationWatch("ws", "a")).toMatchObject({ supported: false, runs: [] });
  });

  it("keeps a draft whose agent could not start", async () => {
    answer({ autopilot: { id: "a9" }, run: { id: "r", status: "skipped" } }, 201);
    expect(await client.createAutomationDraft("ws", { words: "w", assignee_type: "agent", assignee_id: "g" })).toEqual({ id: "a9", started: false });
  });

  it("asks for the road of a choice, an empty one included", async () => {
    answer({});
    await client.getAutomationRoad("ws", "a", { studio: "", lane: "l" });
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toMatch(/road\?studio_workflow_id=&lane_key=l$/);
  });
});
