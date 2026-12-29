import { describe, expect, it } from "vitest";
import { DEFAULT_VERDICT_TABLE } from "../issues/criteria";
import type { IssueWorkflow, TimelineEntry } from "../types";
import {
  addRule,
  DEFAULT_RETURN_WORDS,
  dropRule,
  effectOf,
  isDecisionsOf,
  newDecisions,
  proposals,
  readDecisions,
  readReturns,
  rulesIn,
  withCauses,
  writeCause,
  writeRule,
  type Decision,
  type ReturnLine,
} from "./returns";

const START = Date.parse("2026-01-01T00:00:00Z");
const DAY = 86_400_000;
const workflow = {
  id: "w",
  steps: [
    { status_key: "aside", handler: { type: "none" } },
    { status_key: "build", handler: { type: "agent", id: "builder" } },
    { status_key: "check", handler: { type: "agent", id: "checker" } },
    { status_key: "read", handler: { type: "member", id: "me" } },
  ],
} as unknown as IssueWorkflow;

let n = 0;
const entry = (day: number, o: Partial<TimelineEntry>) =>
  ({ id: `e${++n}`, type: "comment", actor_type: "agent", actor_id: "checker", created_at: new Date(START + day * DAY).toISOString(), ...o }) as TimelineEntry;
const check = (day: number, rows: string[], id?: string) =>
  entry(day, { ...(id && { id }), content: `| AC | Verdict | Cause | Détail | Règle |\n|---|---|---|---|---|\n${rows.join("\n")}` });
const move = (day: number, from: string, to: string, who: "agent" | "member" = "member") =>
  entry(day, { type: "activity", action: "status_changed", actor_type: who, actor_id: "me", details: { from, to } });
const read = (card: string, timeline: TimelineEntry[]) =>
  readReturns({ id: card, identifier: card.toUpperCase(), title: card }, timeline, workflow, DEFAULT_VERDICT_TABLE, DEFAULT_RETURN_WORDS);

describe("readReturns", () => {
  it("AC-N7-1: gives each refused criterion one line with its cause", () => {
    const lines = read("ex-1", [
      check(1, [
        "| AC-1 | Tenu | | | |",
        "| AC-2 | **Pas tenu** (tour 1/3) | Mauvais comportement | Le `total` est faux | Recalculer le total |",
        "| AC-3, AC-4 | Pas prouvé | | | |",
        "| AC-5 | Not held | something else | | |",
      ]),
    ]);
    expect(lines.map(({ criterion, cause, what, suggestion }) => [criterion, cause, what, suggestion])).toEqual([
      ["AC-2", "wrong_behaviour", "Le total est faux", "Recalculer le total"],
      ["AC-3", "proof_missing", "", ""],
      ["AC-4", "proof_missing", "", ""],
      // A cause nobody can read is not guessed.
      ["AC-5", null, "", ""],
    ]);
  });

  it("counts a card a person sent back, with what was said while it was with them", () => {
    const lines = read("ex-1", [
      entry(1, { actor_type: "member", actor_id: "me", content: "An older word" }),
      move(2, "check", "read", "agent"),
      entry(3, { actor_type: "member", actor_id: "me", content: "The button is **too low**" }),
      move(4, "read", "build"),
      move(5, "build", "read", "agent"),
      move(6, "read", "aside"),
      move(7, "read", "build", "agent"),
      move(8, "read", "build"),
    ]);
    expect(lines.map(({ what, cause, criterion }) => [what, cause, criterion])).toEqual([["The button is too low", null, null], ["", null, null]]);
  });
});

const line = (day: number, cause: ReturnLine["cause"], card = `c${day}`, o: Partial<ReturnLine> = {}): ReturnLine => ({
  key: `k${day}`, card: { id: card, identifier: card, title: card }, commentId: `m${day}`, at: START + day * DAY,
  criterion: "AC-1", what: "", cause, by: { type: "agent", id: "checker" }, suggestion: "", ...o,
});
const decision = (o: Partial<Decision> = {}): Decision => ({
  id: "r1", state: "refused", cause: "look", at: START + 5 * DAY, cards: [{ id: "c1", identifier: "EX-1" }], rule: "", skill: null, ...o,
});

describe("proposals", () => {
  // Twelve returns: five for the look, four without proof, two side effects, one nobody explained.
  const twelve = [
    line(1, "look"), line(2, "proof_missing"), line(3, "look"), line(4, "look", "c4", { suggestion: "Compare with the picture" }),
    line(5, "side_effect"), line(6, null), line(7, "proof_missing"), line(8, "look"), line(9, "side_effect"), line(10, "look"),
    line(11, "proof_missing", "c11"), line(11, "proof_missing", "c11", { key: "k11b", criterion: "AC-2" }),
  ];

  it("AC-N7-2: proposes one rule at the third return of a cause, with its cases", () => {
    expect(proposals(twelve.slice(0, 3), [], 3)).toEqual([]);
    const [look, ...others] = proposals(twelve.slice(0, 4), [], 3);
    expect(others).toEqual([]);
    expect(look).toMatchObject({ cause: "look", suggestion: "Compare with the picture" });
    expect(look!.cases.map(({ card }) => card.id)).toEqual(["c4", "c3", "c1"]);
    // Two criteria refused by one check are one return.
    expect(proposals(twelve, [], 3).map(({ cause, cases }) => [cause, cases.length])).toEqual([["proof_missing", 3], ["look", 5]]);
  });

  it("AC-N7-4: does not propose a refused rule again without new cases", () => {
    const refused = decision();
    expect(proposals(twelve.filter(({ cause }) => cause === "look"), [refused], 3)).toEqual([]);
    const more = [...twelve, line(12, "look")];
    expect(proposals(more, [refused], 3).find(({ cause }) => cause === "look")!.cases.map(({ card }) => card.id)).toEqual(["c12", "c10", "c8"]);
  });
});

describe("effectOf", () => {
  const rule = decision({ state: "accepted", at: START + 25 * DAY });
  const cards = Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, at: START + i * DAY }));

  it("AC-N7-5: counts the returns of the cause in the cards before and after", () => {
    // Before: cards 5 to 24. After: cards 25 to 44. The others are outside.
    const returns = [2, 6, 7, 20, 30, 46].map((day) => line(day, "look")).concat(line(8, "environment"), line(21, "look", "c20"));
    expect(effectOf(rule, returns, cards, 20)).toEqual({ before: { cards: 20, returns: 4 }, after: { cards: 20, returns: 1 }, works: true });
    expect(effectOf(rule, [line(6, "look"), line(30, "look")], cards, 20).works).toBe(false);
    expect(effectOf(rule, returns, cards.slice(0, 30), 20)).toMatchObject({ after: { cards: 5 }, works: null });
  });
});

describe("the document of decisions", () => {
  const words = { intro: "Read me", rules: ["State", "Cause", "Cards", "Rule", "Skill", "At"], causes: ["Return", "Card", "Cause"] } as const;

  it("reads back what it wrote, and writes a decision again in its place", () => {
    const accepted = decision({ id: "r2", state: "accepted", rule: "Say `a | b` and stop", skill: { id: "s1", name: "how to work" } });
    let doc = newDecisions("ws", words);
    expect(isDecisionsOf(doc, "ws")).toBe(true);
    expect(isDecisionsOf(doc, "other")).toBe(false);
    doc = writeRule(writeRule(doc, decision()), accepted);
    doc = writeCause(doc, line(3, null), "look");
    doc = writeCause(doc, line(3, null), "side_effect");
    expect(readDecisions(doc)!.rules).toEqual([decision(), accepted]);
    expect(withCauses([line(3, null), line(4, null)], readDecisions(doc)!).map(({ cause }) => cause)).toEqual(["side_effect", null]);
    doc = writeRule(doc, { ...accepted, state: "removed" });
    expect(readDecisions(doc)!.rules.map(({ state }) => state)).toEqual(["refused", "removed"]);
  });
});

describe("the rules in a skill", () => {
  const TITLE = "Learned from returns";

  it.each(["# Work\n\nText\n", "# Work\n\nText", "# Work\n\n", ""])("AC-N7-3: gives back the same text once a rule is undone: %j", (before) => {
    const one = addRule(before, TITLE, "First\n rule");
    expect(rulesIn(one, TITLE)).toEqual(["First rule"]);
    const two = addRule(one, TITLE, "Second");
    expect(rulesIn(two, TITLE)).toEqual(["First rule", "Second"]);
    expect(dropRule(two, TITLE, "Second")).toBe(one);
    expect(dropRule(one, TITLE, "First rule")).toBe(before);
  });

  it("keeps what people wrote around the rules", () => {
    const own = `# Work\n\n## ${TITLE}\n\nWhy they are here.\n\n- Old\n\n## After\n\n- Not a rule\n`;
    expect(rulesIn(own, TITLE)).toEqual(["Old"]);
    expect(addRule(own, TITLE, "New")).toBe(own.replace("- Old\n", "- Old\n- New\n"));
    expect(dropRule(own, TITLE, "Old")).toBe(own.replace("- Old\n", ""));
    expect(dropRule(own, TITLE, "Not a rule")).toBe(own);
  });
});
