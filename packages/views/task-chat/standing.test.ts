// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Squad } from "@multica/core/types";
import { agent, at, comment, IDS, issue, run, runId } from "./harness/fixtures";
import { addressTo, chatStanding, lastAgent, type StandingInput } from "./standing";

const input = (over: Partial<StandingInput> = {}): StandingInput => ({
  issue: issue(),
  step: null,
  idle: false,
  timeline: [],
  tasks: [],
  agents: [agent(IDS.atlas, "Atlas"), agent(IDS.nova, "Nova")],
  squads: [],
  userId: IDS.me,
  guest: false,
  asking: false,
  held: false,
  ...over,
});
const mineIssue = issue({ assignee_type: "member", assignee_id: IDS.me });

describe("who the box writes to", () => {
  it("is the agent that holds the step, whom the server wakes by itself", () => {
    expect(chatStanding(input()).target).toEqual({ type: "agent", id: IDS.nova, usable: true, mention: false });
  });

  it("is the last agent who worked when a person holds it, and has to be named", () => {
    const standing = chatStanding(input({
      issue: mineIssue,
      tasks: [run(runId(1), IDS.nova, { started_at: at(1) }), run(runId(2), IDS.atlas, { started_at: at(5) })],
    }));
    expect(standing.target).toEqual({ type: "agent", id: IDS.atlas, usable: true, mention: true });
  });

  it("does not count a run that never started, and falls back to who last wrote", () => {
    const tasks = [run(runId(1), IDS.nova, { status: "cancelled", started_at: null })];
    expect(lastAgent(tasks, [comment("a", { type: "agent", id: IDS.atlas }, "Hello", at(2))])).toBe(IDS.atlas);
  });

  it("says an agent without a machine, archived or deleted cannot be woken", () => {
    const gone = (agents: StandingInput["agents"]) => chatStanding(input({ agents })).target?.usable;
    expect(gone([agent(IDS.nova, "Nova", { archived_at: at(1) })])).toBe(false);
    expect(gone([agent(IDS.nova, "Nova", { runtime_id: "" })])).toBe(false);
    expect(gone([])).toBe(false);
  });

  it("is the squad that holds the step", () => {
    const squad = { id: "squad-1", archived_at: null } as unknown as Squad;
    expect(chatStanding(input({ issue: issue({ assignee_type: "squad", assignee_id: "squad-1" }), squads: [squad] })).target)
      .toEqual({ type: "squad", id: "squad-1", usable: true, mention: false });
  });

  it("is nobody on a task no agent ever touched", () => {
    expect(chatStanding(input({ issue: mineIssue })).target).toBeNull();
  });
});

describe("what it is doing", () => {
  const state = (over: Partial<StandingInput>) => chatStanding(input(over)).state;
  const running = [run(runId(1), IDS.nova, { status: "running" })];

  it("reads held first, then a question, then the runs, then the person", () => {
    expect(state({ held: true, asking: true, tasks: running })).toBe("held");
    expect(state({ asking: true, tasks: running })).toBe("asking");
    expect(state({ tasks: running })).toBe("working");
    expect(state({ tasks: [run(runId(1), IDS.nova, { status: "queued" })] })).toBe("queued");
    expect(state({ tasks: [run(runId(1), IDS.nova, { status: "deferred", needs_verification_from: IDS.me })] })).toBe("held");
    expect(state({ issue: mineIssue })).toBe("yours");
    expect(state({})).toBe("resting");
  });

  it("separates two people: only the one who holds the step is waited for", () => {
    const theirs = issue({ assignee_type: "member", assignee_id: IDS.other });
    expect(chatStanding(input({ issue: theirs }))).toMatchObject({ mine: false, state: "theirs" });
    expect(chatStanding(input({ issue: theirs, userId: IDS.other }))).toMatchObject({ mine: true, state: "yours" });
  });

  it("takes the workflow's member where nobody is assigned", () => {
    const standing = chatStanding(input({
      issue: issue({ assignee_type: null, assignee_id: null }),
      step: { status_key: "code_review", handler: { type: "member", id: IDS.me }, instructions: "" },
    }));
    expect(standing).toMatchObject({ holder: { type: "member", id: IDS.me }, mine: true });
  });

  it("counts a step the workflow gives to the person while an agent keeps the task", () => {
    const step = { status_key: "code_review", handler: { type: "member" as const, id: IDS.me }, instructions: "" };
    expect(chatStanding(input({ step }))).toMatchObject({ mine: true, state: "yours", target: { id: IDS.nova, mention: false } });
    expect(chatStanding(input({ step, userId: IDS.other })).mine).toBe(false);
  });

  it("waits for nobody on a closed task, and never for a guest", () => {
    expect(chatStanding(input({ issue: mineIssue, idle: true })).mine).toBe(false);
    expect(chatStanding(input({ issue: mineIssue, guest: true, asking: true }))).toMatchObject({ mine: false, state: "theirs" });
  });
});

describe("naming the recipient", () => {
  const mention = `[@Atlas](mention://agent/${IDS.atlas})`;

  it("adds the mention only to a message that names nobody", () => {
    expect(addressTo("Why?", mention)).toBe(`${mention} Why?`);
    expect(addressTo(`See [MUL-1](mention://issue/${IDS.issue})`, mention)).toBe(`${mention} See [MUL-1](mention://issue/${IDS.issue})`);
    expect(addressTo(`[@Nova](mention://agent/${IDS.nova}) why?`, mention)).toBe(`[@Nova](mention://agent/${IDS.nova}) why?`);
    expect(addressTo(`[@Sam](mention://member/${IDS.other}) look`, mention)).toBe(`[@Sam](mention://member/${IDS.other}) look`);
  });
});
