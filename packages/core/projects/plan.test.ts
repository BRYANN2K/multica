import { describe, expect, it } from "vitest";
import type { AgentTask, Issue, IssueBlocker, IssueWaitingSummaryRow, IssueWorkflow } from "../types";
import { agentToRestart, cardOwner, endedWithoutReport, isAbandoned, nobodyNotices, workflowStep, type CardOwner } from "./owner";
import { approvalTarget, countPlan, entryStep, forYou, planCard, planSections, sharedStart, specAgent, startedByMove, stepAsk, stepExits, withoutStart, type PlanCard } from "./plan";

const NOW = Date.parse("2030-01-01T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const ME = "me";
const AFTER = 10 * 60_000;

const workflow = {
  id: "w",
  steps: [
    { status_key: "backlog", handler: { type: "none" }, instructions: "" },
    { status_key: "todo", handler: { type: "agent", id: "writer" }, instructions: "" },
    { status_key: "spec_review", handler: { type: "member", id: ME }, instructions: "" },
    { status_key: "in_progress", handler: { type: "agent", id: "builder" }, instructions: "", back_status_key: "blocked" },
    { status_key: "qa", handler: { type: "agent", id: "checker" }, instructions: "" },
    { status_key: "pr_review", handler: { type: "member", id: ME }, instructions: "" },
    { status_key: "demo", handler: { type: "agent", id: "checker" }, instructions: "", back_status_key: "pr_review" },
    { status_key: "blocked", handler: { type: "member", id: ME }, instructions: "" },
  ],
} as unknown as IssueWorkflow;

let n = 0;
function issue(o: Partial<Issue> = {}): Issue {
  n += 1;
  return {
    id: `i${n}`, number: n, identifier: `EX-${n}`, title: `Card ${n}`, status: "in_progress",
    assignee_type: "agent", assignee_id: "builder", parent_issue_id: null,
    updated_at: ago(60), last_activity_at: ago(60), blocked_by: [], blocked_count: 0, ...o,
  } as Issue;
}
const blocker = (i: Pick<Issue, "id" | "identifier" | "title">, closed = false) =>
  ({ id: i.id, identifier: i.identifier, title: i.title, status: closed ? "done" : "todo", via: "manual", closed }) as IssueBlocker;
const task = (o: Partial<AgentTask>) => ({ id: "t", agent_id: "builder", created_at: ago(5), started_at: ago(4), completed_at: null, status: "running", ...o }) as AgentTask;
const wait = { id: "w", waiting_source: "self" } as unknown as IssueWaitingSummaryRow;

function own(i: Issue, o: { tasks?: AgentTask[]; wait?: IssueWaitingSummaryRow; waitsKnown?: boolean } = {}): CardOwner {
  return cardOwner({
    issue: i, tasks: o.tasks ?? [], step: workflowStep(workflow, i.status), wait: o.wait ?? null,
    waitsKnown: o.waitsKnown ?? true, parked: i.status === "backlog",
  });
}
function card(i: Issue, o: Parameters<typeof own>[1] & { question?: boolean; pr?: boolean } = {}): PlanCard {
  return planCard({
    issue: i, owner: own(i, o), workflow, userId: ME,
    hasQuestion: o.question ?? false, hasPullRequest: o.pr ?? false, now: NOW, nobodyAfter: AFTER,
  });
}

describe("cardOwner", () => {
  it("AC-N1-1: gives each case and each overlap one owner, in order", () => {
    const b = issue();
    const held = { blocked_by: [blocker(b)], blocked_count: 1 };
    const mine = { status: "pr_review", assignee_type: "member", assignee_id: ME } as const;
    expect(own(issue({ ...mine, ...held }), { tasks: [task({})], wait }).kind).toBe("agent");
    expect(own(issue({ ...mine, ...held }), { wait }).kind).toBe("person");
    expect(own(issue({ ...held, status: "backlog" })).kind).toBe("waits");
    expect(own(issue(), { wait }).kind).toBe("waits");
    expect(own(issue({ status: "backlog", assignee_type: null, assignee_id: null })).kind).toBe("backlog");
    expect(own(issue()).kind).toBe("nobody");
  });

  it("AC-N1-1: a queued run counts as someone, a finished one does not", () => {
    expect(own(issue(), { tasks: [task({ status: "queued", started_at: null })] })).toMatchObject({ kind: "agent", started: false });
    expect(own(issue(), { tasks: [task({ status: "failed", completed_at: ago(3) })] })).toMatchObject({ kind: "nobody", since: NOW - 3 * 60_000 });
  });

  it("AC-N1-3: names the agent of the step, not the one the card is assigned to", () => {
    expect(own(issue({ status: "qa" }))).toMatchObject({ kind: "nobody", agentId: "checker" });
    expect(own(issue({ status: "custom" }))).toMatchObject({ agentId: "builder" });
  });

  it("AC-N1-5: names the open blockers only", () => {
    const [a, b] = [issue(), issue()];
    const owner = own(issue({ blocked_by: [blocker(a, true), blocker(b)], blocked_count: 1 }));
    expect(owner.kind === "waits" && owner.blockers.map((x) => x.identifier)).toEqual([b.identifier]);
  });

  it("AC-N1-6: raises no alarm when the waits were not read", () => {
    const owner = own(issue(), { waitsKnown: false });
    expect(owner.kind).toBe("unknown");
    expect(isAbandoned(owner, NOW, AFTER)).toBe(false);
    expect(nobodyNotices(new Map([["a", owner]]), {}, NOW, AFTER).notify).toEqual([]);
  });
});

describe("nobodyNotices", () => {
  const nobody = (since: number): CardOwner => ({ kind: "nobody", since, agentId: "builder" });
  const at = (minutes: number) => NOW + minutes * 60_000;

  it("AC-N1-2: says nothing at 9 minutes, once at 10, still once at 40", () => {
    const owners = new Map([["a", nobody(NOW)]]);
    let state = nobodyNotices(owners, {}, at(9), AFTER);
    expect(state.notify).toEqual([]);
    state = nobodyNotices(owners, state.reported, at(10), AFTER);
    expect(state.notify).toEqual(["a"]);
    state = nobodyNotices(owners, state.reported, at(40), AFTER);
    expect(state.notify).toEqual([]);
  });

  it("AC-N1-2: a comment does not repeat it, someone taking the card in between does", () => {
    const first = nobodyNotices(new Map([["a", nobody(NOW)]]), {}, at(10), AFTER);
    const commented = nobodyNotices(new Map([["a", nobody(at(15))]]), first.reported, at(30), AFTER);
    expect(commented.notify).toEqual([]);
    const taken = nobodyNotices(new Map<string, CardOwner>([["a", { kind: "agent", agentId: "x", since: 0, started: true }]]), commented.reported, at(31), AFTER);
    expect(taken.reported).toEqual({});
    expect(nobodyNotices(new Map([["a", nobody(at(35))]]), taken.reported, at(45), AFTER).notify).toEqual(["a"]);
  });

  it("keeps what was reported while the waits cannot be read", () => {
    const unread = nobodyNotices(new Map<string, CardOwner>([["a", { kind: "unknown" }]]), { a: NOW }, at(20), AFTER);
    expect(unread).toEqual({ notify: [], reported: { a: NOW } });
  });
});

it("AC-N1-7: tells a lost machine from a failed run", () => {
  expect(endedWithoutReport({ status: "failed", failure_reason: "runtime_offline" })).toBe(true);
  expect(endedWithoutReport({ status: "failed", failure_reason: "agent_error" })).toBe(false);
  expect(endedWithoutReport({ status: "completed", failure_reason: "" })).toBe(false);
});

describe("agentToRestart", () => {
  const crashed = task({ status: "failed", completed_at: ago(3) });
  const ask = (i: Issue, tasks: AgentTask[], restartedAt?: string) =>
    agentToRestart({ issue: i, owner: own(i, { tasks }), tasks, workflow, restartedAt, now: NOW });

  it("AC-N1-9: restarts a crashed run once at a step", () => {
    const i = issue({ updated_at: ago(3), last_activity_at: ago(3) });
    expect(ask(i, [crashed])).toBe("builder");
    expect(ask(i, [crashed], "in_progress")).toBeNull();
    expect(ask(i, [crashed], "qa")).toBe("builder");
  });

  it("AC-N1-9: leaves a run that ended, was stopped, or had no approval before it", () => {
    const i = issue();
    expect(ask(i, [task({ status: "completed", completed_at: ago(3) })])).toBeNull();
    expect(ask(i, [task({ status: "cancelled", completed_at: ago(3) })])).toBeNull();
    expect(ask(i, [])).toBeNull();
    expect(ask(issue({ status: "todo", assignee_id: "writer" }), [task({ ...crashed, agent_id: "writer" })])).toBeNull();
    expect(ask(i, [crashed, task({ id: "t2" })])).toBeNull();
    expect(ask(i, [task({ status: "failed", completed_at: new Date(NOW - 20_000).toISOString() })])).toBeNull();
  });
});

describe("planCard", () => {
  it("AC-P1-1: counts 14 cards once each", () => {
    const b = issue();
    const held = { blocked_by: [blocker(b)], blocked_count: 1 };
    const mine = { assignee_type: "member", assignee_id: ME } as const;
    const cards = [
      card(b, { tasks: [task({})] }), card(issue(), { tasks: [task({})] }), card(issue({ status: "qa" }), { tasks: [task({ agent_id: "checker" })] }),
      card(issue({ ...mine, status: "pr_review" }), { pr: true }), card(issue({ ...mine, ...held, status: "spec_review" })), card(issue(held), { question: true, tasks: [task({})] }),
      card(issue(held)), card(issue(held)), card(issue(), { wait }),
      card(issue({ status: "backlog", assignee_type: null })), card(issue({ status: "backlog", assignee_type: null })),
      card(issue()), card(issue({ updated_at: ago(2), last_activity_at: ago(2) })), card(issue(), { tasks: [task({ status: "queued" })] }),
    ];
    const counts = countPlan(cards);
    expect(counts).toEqual({ you: 3, nobody: 1, running: 3, blocked: 3, no_spec: 2, queued: 2 });
    expect(Object.values(counts).reduce((a, b2) => a + b2)).toBe(14);
  });

  it("AC-P1-2: says what to do on each card that waits for the viewer", () => {
    const mine = { assignee_type: "member", assignee_id: ME } as const;
    const read = card(issue({ ...mine, status: "pr_review" }), { pr: true });
    const asked = card(issue({ status: "qa" }), { question: true });
    const spec = card(issue({ ...mine, status: "spec_review" }));
    const runs = card(issue(), { tasks: [task({})] });
    const list = forYou([spec, read, runs, asked]);
    expect(list.map((c) => c.ask)).toEqual(["answer", "review", "approve"]);
    expect(card(issue({ ...mine, status: "blocked" })).ask).toBe("unblock");
    expect(card(issue(mine)).ask).toBe("work");
  });

  it("asks for an approval once, at the first checkpoint after agents, and not of work already done", () => {
    const step = (status_key: string, type: string, more: object = {}) => ({ status_key, handler: type === "none" ? { type } : { type, id: type === "member" ? ME : "a" }, instructions: "", ...more });
    const flow = {
      ...workflow,
      steps: [step("s1", "member"), step("s2", "agent"), step("s3", "member"), step("s4", "agent"), step("s5", "member"), step("s6", "agent"), step("s7", "member"), step("s8", "agent"), step("blocked", "member"), step("cancelled", "none")],
    } as IssueWorkflow;
    expect(["s1", "s3", "s5", "s7", "blocked"].map((key) => stepAsk(flow, key))).toEqual([null, "approve", "review", "review", "unblock"]);
    // A person on a step off the path changes nothing to the others.
    const two = { ...flow, steps: [step("s2", "agent"), step("s3", "member"), step("s4", "agent"), step("blocked", "member")] } as IssueWorkflow;
    expect(stepAsk(two, "s3")).toBe("review");
    // Nor does one on a step the task may pass by: promoting a version is a review, the way back is only for a broken one.
    const release = { ...flow, steps: [step("s2", "agent"), step("s3", "member"), step("s4", "agent"), step("s5", "member", { optional: true }), step("s6", "agent")] } as IssueWorkflow;
    expect(stepAsk(release, "s3")).toBe("review");
    expect(stepExits(flow, "s7")).toEqual({ next: "s8", back: null });
    expect(approvalTarget(flow, "s3")).toEqual({ status: "s4", type: "agent", id: "a" });
    expect(approvalTarget(flow, "s8")).toBeNull();
    // Once there is a pull request, there is work to look at.
    const done = issue({ assignee_type: "member", assignee_id: ME, status: "s3" });
    const input = { issue: done, owner: { kind: "person", memberId: ME } as CardOwner, workflow: flow, userId: ME, hasQuestion: false, hasPullRequest: false, now: Date.now(), nobodyAfter: 0 };
    expect(planCard(input).ask).toBe("approve");
    expect(planCard({ ...input, hasChanges: true }).ask).toBe("review");
  });

  it("reads what a step asks from its place in the workflow, whatever its name", () => {
    const renamed = { ...workflow, steps: workflow.steps.map((s, i) => ({ ...s, status_key: `s${i}`, ...(s.back_status_key && { back_status_key: `s${workflow.steps.findIndex((x) => x.status_key === s.back_status_key)}` }) })) };
    expect(renamed.steps.map((s) => stepAsk(renamed, s.status_key))).toEqual([null, null, "approve", null, null, "review", null, "unblock"]);
    const short = { ...workflow, steps: [workflow.steps[3]!, workflow.steps[5]!, workflow.steps[4]!] };
    expect(stepAsk(short, "pr_review")).toBe("review");
    expect(stepAsk(null, "spec_review")).toBeNull();
  });

  it("AC-P1-7: takes a card out of the backlog to the first step that is not one", () => {
    expect(entryStep(workflow, (s) => s === "backlog")?.status_key).toBe("todo");
    expect(entryStep({ ...workflow, steps: workflow.steps.slice(2) }, () => false)?.status_key).toBe("spec_review");
    expect(entryStep(null, () => false)).toBeNull();
  });

  it("leaves the cards of another person out of For you", () => {
    expect(card(issue({ status: "in_progress", assignee_type: "member", assignee_id: "other" }))).toMatchObject({ group: "queued", ask: null });
  });

  it("finds who wrote the spec", () => {
    expect(specAgent(workflow, "spec_review")).toBe("writer");
    expect(specAgent(workflow, "unknown")).toBeNull();
  });
});

describe("planSections", () => {
  it("AC-P1-5: puts linked cards in one group, blockers first", () => {
    const a = issue({ title: "Shop: Cart, lot 1" });
    const c = issue({ title: "Shop: Cart, lot 3" });
    const b = issue({ title: "Shop: Cart, lot 2", blocked_by: [blocker(a)] });
    c.blocked_by = [blocker(b)];
    const plan = planSections([card(c), card(b), card(a)], "Shop");
    expect(plan.sections).toHaveLength(1);
    expect(plan.sections[0]!.cards.map((x) => x.issue.id)).toEqual([a.id, b.id, c.id]);
    expect(plan.sections[0]!.title).toBe("Shop: Cart");
    expect(plan.sections[0]!.loop).toEqual([]);
  });

  it("AC-P1-5: groups the cards of one parent, and counts what is finished", () => {
    const finished = issue();
    const [a, b] = [issue({ parent_issue_id: "p", blocked_by: [blocker(finished, true)] }), issue({ parent_issue_id: "p" })];
    const { sections } = planSections([card(a), card(b)]);
    expect(sections[0]!.cards).toHaveLength(2);
    expect(sections[0]!.done.map((d) => d.id)).toEqual([finished.id]);
  });

  it("AC-P1-6: shows each card of a loop once and names it", () => {
    const [a, b, c] = [issue(), issue(), issue()];
    a.blocked_by = [blocker(b)];
    b.blocked_by = [blocker(a)];
    c.blocked_by = [blocker(b)];
    const [section] = planSections([card(a), card(b), card(c)]).sections;
    expect(section!.cards.map((x) => x.issue.id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(section!.loop).toEqual([a.identifier, b.identifier]);
  });

  it("splits the cards linked to none", () => {
    const plan = planSections([card(issue()), card(issue({ status: "backlog", assignee_type: null }))]);
    expect([plan.sections.length, plan.alone.length, plan.noSpec.length]).toEqual([0, 1, 1]);
  });
});

describe("the exits of a step", () => {
  const step = (status_key: string, more: object = {}) => ({ status_key, handler: { type: "none" }, instructions: "", ...more });
  const workflow = {
    steps: [step("go"), step("making", { back_status_key: "stuck" }), step("read", { next_status_key: "live", back_status_key: "making" }), step("stuck"), step("live")],
  } as unknown as IssueWorkflow;

  it("goes on to the step it names, else the one after, and back where the workflow says", () => {
    expect(stepExits(workflow, "read")).toEqual({ next: "live", back: "making" });
    expect(stepExits(workflow, "go")).toEqual({ next: "making", back: null });
  });

  it("does not send a side step on into the step written after it", () => {
    expect(stepExits(workflow, "stuck")).toEqual({ next: null, back: null });
    expect(stepExits(workflow, "nowhere")).toEqual({ next: null, back: null });
    expect(stepExits(null, "go")).toEqual({ next: null, back: null });
  });
});

describe("who a move starts", () => {
  const step = (status_key: string, type = "none", id = "") => ({ status_key, handler: { type, id }, instructions: "" });
  const workflow = {
    steps: [
      step("later", "agent", "kit"), step("build", "agent", "kit"), step("team", "squad", "crew"), step("read", "member", "me"),
      step("lead", "project_lead"), step("author", "creator"), step("open"), step("live", "agent", "kit"),
    ],
  } as unknown as IssueWorkflow;
  const starts = (status: string, o: Partial<Issue> = {}, lead: { type: string; id: string } | null = null) =>
    startedByMove({
      workflow,
      issue: issue({ status: "read", assignee_type: "agent", assignee_id: "ada", creator_type: "agent", creator_id: "quinn", ...o }),
      status,
      lead,
      isParked: (key) => key === "later",
      closes: (key) => key === "live",
    });

  it("is who holds the step the task goes to", () => {
    expect(starts("build")).toEqual({ type: "agent", id: "kit" });
    expect(starts("team")).toEqual({ type: "squad", id: "crew" });
    expect(starts("lead", {}, { type: "agent", id: "lou" })).toEqual({ type: "agent", id: "lou" });
    expect(starts("author")).toEqual({ type: "agent", id: "quinn" });
  });

  it("is nobody for a person, a closing or parked step, or a blocked task", () => {
    expect(starts("read")).toBeNull();
    expect(starts("lead", {}, { type: "member", id: "me" })).toBeNull();
    expect(starts("live")).toBeNull();
    expect(starts("later")).toBeNull();
    expect(starts("build", { blocked_count: 1 })).toBeNull();
  });

  it("is the one that has the task only when it leaves a parked step", () => {
    expect(starts("open")).toBeNull();
    expect(starts("open", { status: "later" })).toEqual({ type: "agent", id: "ada" });
    expect(starts("lead", { status: "later" })).toEqual({ type: "agent", id: "ada" });
  });
});

describe("titles", () => {
  it("keeps the longest start most cards share", () => {
    const titles = ["Shop: Cart, lot 1", "Shop: Cart, lot 2", "Shop: small fixes"];
    expect(sharedStart(titles)).toBe("Shop: Cart");
    expect(sharedStart(["Shop: a cart", "Shop: a till"], "shop")).toBeNull();
    expect(sharedStart(["One", "Two"])).toBeNull();
  });
  it("drops what the heading says", () => {
    expect(withoutStart("Shop : Cart, lot 1", "Shop : Cart")).toBe("Lot 1");
    expect(withoutStart("Shopping list", "Shop")).toBe("Shopping list");
    expect(withoutStart("Shop", "Shop")).toBe("Shop");
  });
});
