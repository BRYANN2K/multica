// @vitest-environment node
import { describe, expect, it } from "vitest";
import { approvalTarget, stepExits } from "../projects/plan";
import type { FactoryStep, FactoryWorkflow } from "../types/factory";
import { orderByStep, taskHolder, taskSteps, workflowForLane, type TaskStepHistory, defaultTask } from "./task-steps";

const step = (key: string, more: Partial<FactoryStep> = {}): FactoryStep => ({
  status_key: key,
  handler: { type: "none" },
  instructions: "",
  ...more,
});
const chain = (n: number) => Array.from({ length: n }, (_, i) => step(`step-${i + 1}`));
const history = (visited: string[], returns: Record<string, number> = {}, lastLeft?: string): TaskStepHistory => ({
  visited: new Set(visited),
  returns: new Map(Object.entries(returns)),
  lastLeft,
});
const states = (steps: ReturnType<typeof taskSteps>) => steps.map((s) => `${s.key}:${s.state}`);

describe("taskSteps", () => {
  it.each([1, 6, 12, 20])("lists a chain of %i steps in order, passed up to the current one", (n) => {
    const at = Math.floor(n / 2);
    const result = taskSteps({
      steps: chain(n),
      status: `step-${at + 1}`,
      history: history(chain(at + 1).map((s) => s.status_key)),
    });
    expect(result.map((s) => s.key)).toEqual(chain(n).map((s) => s.status_key));
    expect(result.map((s) => s.state)).toEqual([
      ...Array(at).fill("passed"),
      "current",
      ...Array(n - at - 1).fill("upcoming"),
    ]);
    expect(result.filter((s) => s.current)).toHaveLength(1);
  });

  it("keeps the fixed side statuses out unless the task is on one", () => {
    const steps = [step("backlog"), step("build"), step("blocked"), step("done"), step("cancelled")];
    expect(taskSteps({ steps, status: "build" }).map((s) => s.key)).toEqual(["build", "done"]);
    expect(states(taskSteps({ steps, status: "backlog" }))).toEqual(["backlog:current", "build:upcoming", "done:upcoming"]);
  });

  it("checks every step of a finished task, the last one included", () => {
    const result = taskSteps({ steps: [step("build"), step("done")], status: "done", done: true });
    expect(states(result)).toEqual(["build:passed", "done:passed"]);
    expect(result[1]!.current).toBe(true);
  });

  it.each([
    ["waiting", { waiting: true }],
    ["failed", { failed: true, waiting: true }],
    ["held", { held: true, failed: true, waiting: true }],
    ["blocked", { blocked: true, held: true }],
  ] as const)("says the current step is %s", (state, flags) => {
    expect(taskSteps({ steps: chain(3), status: "step-2", ...flags })[1]).toMatchObject({ state, current: true });
  });

  it("shows a task set to blocked on the step it was left on", () => {
    const steps = [...chain(3), step("blocked")];
    const result = taskSteps({ steps, status: "blocked", history: history(["step-1", "step-2", "blocked"], {}, "step-2") });
    expect(states(result)).toEqual(["step-1:passed", "step-2:blocked", "step-3:upcoming"]);
  });

  it("tells a step the task was placed beyond from one the way jumps over", () => {
    const result = taskSteps({ steps: chain(3), status: "step-3", history: history(["step-1", "step-3"]) });
    expect(states(result)).toEqual(["step-1:passed", "step-2:bypassed", "step-3:current"]);
  });

  it("reads every earlier step as passed while the history is unknown", () => {
    expect(states(taskSteps({ steps: chain(3), status: "step-3" }))).toEqual([
      "step-1:passed",
      "step-2:passed",
      "step-3:current",
    ]);
  });

  it("marks a step the way jumps over as optional", () => {
    const steps = [step("a", { next_status_key: "c" }), step("b"), step("c")];
    expect(states(taskSteps({ steps, status: "a" }))).toEqual(["a:current", "b:optional", "c:upcoming"]);
  });

  it("marks a step its workflow calls optional, ahead and behind", () => {
    const steps = [step("a"), step("b", { optional: true }), step("c")];
    expect(states(taskSteps({ steps, status: "a" }))).toEqual(["a:current", "b:optional", "c:upcoming"]);
    const history = { visited: new Set(["a", "c"]), returns: new Map<string, number>() };
    expect(states(taskSteps({ steps, status: "c", history }))).toEqual(["a:passed", "b:optional", "c:current"]);
  });

  describe("lanes", () => {
    const lanes = [{ key: "full", name: "Full" }, { key: "short", name: "Short" }];
    const steps = [step("a"), step("b", { lane_keys: ["full"] }), step("c"), step("d", { lane_keys: ["full"] })];

    it("skips the steps of other lanes, before and after the current one", () => {
      expect(states(taskSteps({ steps, lanes, laneKey: "short", status: "c" }))).toEqual([
        "a:passed",
        "b:skipped",
        "c:current",
        "d:skipped",
      ]);
    });

    it("takes the default lane for an unsorted task or a removed lane", () => {
      for (const laneKey of [null, "gone"]) {
        const result = taskSteps({ steps, lanes, defaultLaneKey: "short", laneKey, status: "a" });
        expect(result[1]!.state).toBe("skipped");
      }
    });

    it("keeps a step the task went through although its lane skips it", () => {
      const result = taskSteps({ steps, lanes, laneKey: "short", status: "c", history: history(["a", "b", "c"]) });
      expect(result[1]!.state).toBe("passed");
    });

    it("skips nothing in a workflow without lanes", () => {
      expect(states(taskSteps({ steps, status: "c", laneKey: "short" }))).toEqual([
        "a:passed",
        "b:passed",
        "c:current",
        "d:upcoming",
      ]);
    });
  });

  it("adds the status its workflow no longer has, and passes only what history shows", () => {
    const result = taskSteps({ steps: chain(3), status: "removed", history: history(["step-1", "removed"]) });
    expect(states(result)).toEqual(["step-1:passed", "step-2:upcoming", "step-3:upcoming", "removed:current"]);
    expect(result[3]!.missing).toBe(true);
  });

  it("counts a step the task was sent back to twice", () => {
    const result = taskSteps({
      steps: chain(3),
      status: "step-2",
      history: history(["step-1", "step-2", "step-3"], { "step-2": 2 }),
    });
    expect(result[1]).toMatchObject({ state: "current", returns: 2 });
    // What comes after is to be done again.
    expect(result[2]).toMatchObject({ state: "upcoming", returns: 0 });
  });

  it("has nothing to list for a workflow without steps but the task's own status", () => {
    expect(states(taskSteps({ steps: [], status: "todo" }))).toEqual(["todo:current"]);
  });
});

describe("taskHolder", () => {
  const me = "me";

  it("names the agent at work, not waiting", () => {
    expect(taskHolder({ state: "working", assigneeType: "agent", assigneeId: "a", runningAgentId: "b", me })).toEqual({
      holder: { kind: "agent", id: "b" },
      waiting: false,
    });
    expect(taskHolder({ state: "queued", assigneeType: "squad", assigneeId: "s", me }).holder).toEqual({ kind: "squad", id: "s" });
  });

  it("waits for the viewer when no other person is named", () => {
    expect(taskHolder({ state: "waits", assigneeType: "agent", assigneeId: "a", me })).toEqual({
      holder: { kind: "you" },
      waiting: true,
    });
  });

  it("waits for the person a hold names, else the member assigned", () => {
    expect(taskHolder({ state: "waits", holdPersonId: "other", assigneeType: "member", assigneeId: me, me }).holder).toEqual({
      kind: "member",
      id: "other",
    });
    expect(taskHolder({ state: "idle", assigneeType: "member", assigneeId: me, me })).toEqual({
      holder: { kind: "you" },
      waiting: true,
    });
  });

  it("has no holder for an unassigned task", () => {
    expect(taskHolder({ state: "idle", me })).toEqual({ holder: null, waiting: false });
  });
});

describe("orderByStep", () => {
  it("orders by step, keeps the given order inside one and puts strays last", () => {
    const tasks = [
      { id: 1, status_key: "b" },
      { id: 2, status_key: "gone" },
      { id: 3, status_key: "a" },
      { id: 4, status_key: "b" },
    ];
    expect(orderByStep(tasks, ["a", "b"]).map((t) => t.id)).toEqual([3, 1, 4, 2]);
  });
});

describe("the task a studio opens", () => {
  const task = (id: string, over: { you?: boolean; working?: boolean } = {}) => ({
    id,
    holder: over.you ? { you: true } : { you: false },
    working: over.working ?? false,
  });

  it("is the one that waits for the person, else one being worked on, else the first", () => {
    const tasks = [task("a"), task("b", { working: true }), task("c", { you: true })];
    expect(defaultTask(tasks)?.id).toBe("c");
    expect(defaultTask(tasks.slice(0, 2))?.id).toBe("b");
    expect(defaultTask(tasks.slice(0, 1))?.id).toBe("a");
    expect(defaultTask([{ holder: null, working: false }])).toEqual({ holder: null, working: false });
    expect(defaultTask([])).toBeNull();
  });
});

describe("the workflow of a lane", () => {
  // Three lanes of six, four and two steps; the second and the fourth belong to a person.
  const lanes = [{ key: "longue", name: "Longue" }, { key: "短い", name: "短い" }, { key: "éclair", name: "Éclair" }];
  const person = { handler: { type: "member", id: "me" } } as Partial<FactoryStep>;
  const flow = {
    id: "w",
    lanes,
    default_lane_key: "longue",
    steps: [
      step("plan", { next_status_key: "agree" }),
      step("agree", { ...person, next_status_key: "code", back_status_key: "plan", lane_keys: ["longue"] }),
      step("code", { next_status_key: "look" }),
      step("blocked", person),
      step("look", { next_status_key: "sign", back_status_key: "agree", lane_keys: ["longue", "短い"] }),
      step("sign", { ...person, next_status_key: "ship", back_status_key: "look", lane_keys: ["longue", "短い"] }),
      step("ship"),
    ],
  } as unknown as FactoryWorkflow;
  const exits = (lane: string | null, status: string) => stepExits(workflowForLane(flow, lane, status), status);

  it.each([
    ["longue", "plan", "agree", null],
    ["短い", "plan", "code", null],
    ["éclair", "plan", "code", null],
    ["longue", "code", "look", null],
    ["短い", "code", "look", null],
    ["éclair", "code", "ship", null],
    ["短い", "look", "sign", "plan"],
    [null, "plan", "agree", null],
    ["gone", "plan", "agree", null],
  ])("on %s, leaves %s for %s, or back to %s", (lane, status, next, back) => {
    expect(exits(lane, status)).toEqual({ next, back });
  });

  it("lets a task someone placed off its lane leave it", () => {
    expect(exits("éclair", "sign")).toEqual({ next: "ship", back: "code" });
  });

  it("starts who holds the step the approval really leads to", () => {
    const held = { ...flow, steps: flow.steps.map((s) => (s.status_key === "code" ? { ...s, handler: { type: "agent" as const, id: "a" } } : s)) };
    expect(approvalTarget(workflowForLane(held, "éclair", "plan"), "plan")).toEqual({ status: "code", type: "agent", id: "a" });
  });

  it("is the workflow itself when nothing is skipped", () => {
    expect(workflowForLane(flow, "longue", "plan")).toBe(flow);
    const bare = { id: "b", steps: [step("a"), step("b")] } as unknown as FactoryWorkflow;
    expect(workflowForLane(bare, "éclair", "a")).toBe(bare);
  });
});
