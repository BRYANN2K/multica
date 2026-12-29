import { describe, expect, it } from "vitest";
import { DEFAULT_VERDICT_TABLE } from "../issues/criteria";
import type { IssueWorkflow, TimelineEntry } from "../types";
import {
  goStep,
  lastWeeks,
  median,
  scoreCards,
  scoreModels,
  scorePeriod,
  type CardHistory,
  type CardScore,
  type ScoredTask,
  type ScoreRules,
} from "./scoreboard";

const HOUR = 3_600_000;
// Noon on this computer's clock, so that no night falls in the first hours.
const START = new Date(2030, 0, 2, 12).getTime();
const at = (hours: number) => new Date(START + hours * HOUR).toISOString();

const workflow = {
  id: "w",
  steps: [
    { status_key: "aside", handler: { type: "none" } },
    { status_key: "write", handler: { type: "agent", id: "writer" } },
    { status_key: "agree", handler: { type: "member", id: "me" } },
    { status_key: "build", handler: { type: "agent", id: "builder" } },
    { status_key: "check", handler: { type: "agent", id: "checker" } },
    { status_key: "read", handler: { type: "member", id: "me" } },
  ],
} as unknown as IssueWorkflow;

const rules: ScoreRules = {
  words: DEFAULT_VERDICT_TABLE,
  isParked: (status) => status === "aside",
  isDone: (status) => status === "over",
  nightFrom: 0,
  nightTo: 8,
  now: START + 10 * HOUR,
};

let n = 0;
const entry = (hours: number, o: Partial<TimelineEntry>) => ({ id: `e${++n}`, type: "activity", actor_type: "agent", actor_id: "x", created_at: at(hours), ...o }) as TimelineEntry;
const move = (hours: number, from: string, to: string) => entry(hours, { action: "status_changed", details: { from, to } });
const verdicts = (hours: number, cells: string[], agent = "checker") =>
  entry(hours, { type: "comment", actor_id: agent, content: `AC | Verdict\n---|---\n${cells.map((c, i) => `AC-${i + 1} | ${c}`).join("\n")}` });
const run = (from: number, to: number | null, agent = "builder", id = `r${++n}`): ScoredTask => ({
  id, agent_id: agent, created_at: at(from), started_at: at(from), completed_at: to === null ? null : at(to), status: to === null ? "running" : "completed",
});
const card = (id: string, status: string, timeline: TimelineEntry[], tasks: ScoredTask[]): CardHistory => ({
  issue: { id, identifier: id, title: id, status, blocked_by: [] }, timeline, tasks, workflow,
});
const hoursOf = (score: CardScore) => {
  const sums: Record<string, number> = {};
  for (const { kind, from, to } of score.time) sums[kind] = (sums[kind] ?? 0) + (to - from) / HOUR;
  return sums;
};

describe("scoreCards", () => {
  it("AC-N8-4: gives each kind of wait its own place", () => {
    const timeline = [
      move(0, "agree", "build"),
      move(2, "build", "read"),
      move(3, "read", "aside"),
      move(4, "aside", "check"),
      entry(5, { action: "blocker_added", details: { blocker_id: "b" } }),
      entry(6, { action: "blocker_removed", details: { blocker_id: "b" } }),
      entry(7, { action: "wakeup_created", details: { wakeup: { id: "w1" } } }),
      entry(8, { action: "wakeup_triggered", details: { wakeup: { id: "w1" } } }),
    ];
    const [score] = scoreCards([card("a", "check", timeline, [run(0, 1)])], rules, );
    // 1 h of work, then: left alone, a person, put aside, alone, a card, alone, an event, alone.
    expect(hoursOf(score!)).toEqual({ agent: 1, nobody: 1 + 1 + 1 + 2, person: 1, paused: 1, waits: 2 });
  });

  it("AC-N8-4: does not call the night a loss, and lets an agent work through it", () => {
    const night = { ...rules, now: START + 22 * HOUR };
    const [alone] = scoreCards([card("a", "check", [move(0, "agree", "check")], [run(0, 1)])], night);
    expect(hoursOf(alone!)).toEqual({ agent: 1, nobody: 11 + 2, night: 8 });
    const [busy] = scoreCards([card("a", "check", [move(0, "agree", "check")], [run(0, null)])], night);
    expect(hoursOf(busy!)).toEqual({ agent: 22 });
    const [none] = scoreCards([card("a", "check", [move(0, "agree", "check")], [run(0, 1)])], { ...night, nightTo: 0 });
    expect(hoursOf(none!)).toEqual({ agent: 1, nobody: 21 });
  });

  it("ends a wait when the card it was for ends", () => {
    const blocked = card("a", "check", [move(0, "agree", "check"), entry(1, { action: "blocker_added", details: { blocker_id: "b" } })], [run(0, 1)]);
    const blocker = card("b", "over", [move(0, "agree", "build"), move(4, "read", "over")], [run(0, 1)]);
    expect(hoursOf(scoreCards([blocked, blocker], rules)[0]!)).toEqual({ agent: 1, waits: 3, nobody: 6 });
  });

  it("measures from the go to the end, and the run that was checked", () => {
    const built = run(1, 2);
    const timeline = [move(0, "write", "agree"), move(1, "agree", "build"), verdicts(3, ["Held", "**Not proven** (round 1/3)"]), verdicts(4, ["Held"]), move(5, "read", "over")];
    const [score] = scoreCards([card("a", "over", timeline, [built, run(2, 3, "checker")])], rules);
    expect(score!.delivery).toEqual({ at: START + 5 * HOUR, ms: 4 * HOUR });
    expect(score!.firstCheck).toEqual({ at: START + 3 * HOUR, held: false, runId: built.id, runMs: HOUR });
    expect(score!.checks.map(({ total, notProven }) => [total, notProven])).toEqual([[2, 1], [1, 0]]);
  });

  it("finds the go from the order of the steps, not from a name", () => {
    expect(goStep(workflow, rules.isParked)).toBe("build");
    expect(goStep({ ...workflow, steps: workflow.steps.slice(0, 2) }, rules.isParked)).toBe("write");
    expect(goStep(null, rules.isParked)).toBeNull();
  });
});

describe("scorePeriod", () => {
  it("AC-N8-2: counts as many cards as it lists, and each moment in one week", () => {
    const cards = [
      card("a", "over", [move(0, "agree", "build"), verdicts(1, ["Held"]), move(2, "read", "over")], [run(0, 1)]),
      card("b", "check", [move(0, "agree", "build"), verdicts(1, ["Not held", "Not proven"])], [run(0, 1)]),
    ];
    const scores = scoreCards(cards, rules);
    const period = scorePeriod(scores, START, START + 5 * HOUR, HOUR / 6);
    expect(period.checked).toEqual({ value: 2, cards: ["a", "b"] });
    expect(period.held).toEqual({ value: 1, cards: ["a"] });
    expect(period.notProven).toEqual({ value: 1, cards: ["b"] });
    expect(period.delivery).toEqual({ value: 2 * HOUR, cards: ["a"] });
    expect(period.nobody.cards).toEqual(["a", "b"]);
    const later = scorePeriod(scores, START + 5 * HOUR, START + 10 * HOUR, HOUR / 6);
    expect(later.checked.value).toBe(0);
    expect(period.time.nobody.value + later.time.nobody.value).toBe((1 + 9) * HOUR);
    // Left alone once, before this period.
    expect(later.nobody.value).toBe(0);
  });

  it("starts weeks on Monday, one after the other", () => {
    const weeks = lastWeeks(START, 60);
    expect(weeks.every(({ from }) => new Date(from).getDay() === 1 && new Date(from).getHours() === 0)).toBe(true);
    expect(weeks.slice(1).every(({ to }, i) => to === weeks[i]!.from)).toBe(true);
    expect(weeks[0]!.from).toBeLessThanOrEqual(START);
    expect(weeks[0]!.to).toBeGreaterThan(START);
  });

  it("takes the middle", () => {
    expect([median([]), median([3, 1, 2]), median([4, 1, 2, 3])]).toEqual([null, 2, 2.5]);
  });
});

describe("scoreModels", () => {
  const checked = (count: number) =>
    Array.from({ length: count }, (_, i): CardScore => ({
      issueId: `c${i}`, firstCheck: { at: START, held: i === 0, runId: `r${i}`, runMs: HOUR }, checks: [], delivery: null, time: [],
    }));
  const models = new Map(Array.from({ length: 20 }, (_, i) => [`r${i}`, "model-a"]));

  it("AC-N8-3: compares a model from 20 first checks", () => {
    expect(scoreModels(checked(19), models, 0, 20)).toMatchObject([{ model: "model-a", checks: { value: 19 }, comparable: false }]);
    expect(scoreModels(checked(20), models, 0, 20)).toMatchObject([{ checks: { value: 20 }, held: { value: 1 }, run: HOUR, comparable: true }]);
  });

  it("leaves out a run whose model is not known", () => {
    expect(scoreModels(checked(2), new Map([["r0", ""]]), 0, 1)).toEqual([]);
  });
});
