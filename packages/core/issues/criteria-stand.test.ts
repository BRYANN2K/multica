// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { IssueCase, IssueVerdict, TimelineEntry } from "../types";
import { DEFAULT_VERDICT_TABLE } from "./criteria";
import { readCriteriaStand } from "./criteria-stand";

const SPEC = "- AC-1: The cart is kept 30 days\n- AC-2: The date is shown";
let count = 0;
const verdict = (criterion: string, result: IssueVerdict["result"], more: Partial<IssueVerdict> = {}): IssueVerdict => ({
  id: `v${++count}`, issue_id: "i", criterion, position: count, result, note: "", status_key: "check",
  author_type: "agent", author_id: "a", failures: 0, updated_at: "2026-01-02T00:00:00Z", ...more,
});
const tried = (criterion: string, more: Partial<IssueCase> = {}): IssueCase => ({ ...verdict(criterion, "fail"), kind: "case", blocking: false, ...more });
const table = (rows: [string, string][], actor_type = "agent"): TimelineEntry =>
  ({ type: "comment", id: `c${++count}`, actor_type, actor_id: "a", created_at: "2026-01-01T00:00:00Z", content: `| AC | Verdict |\n| --- | --- |\n${rows.map(([id, word]) => `| ${id} | ${word} |`).join("\n")}` }) as TimelineEntry;
const ALL_HELD = table([["AC-1", "Held"], ["AC-2", "Held"]]);

const stand = ({ spec = SPEC, timeline = [] as TimelineEntry[], verdicts = [] as IssueVerdict[], cases = [] as IssueCase[] }) =>
  readCriteriaStand(spec, timeline, { verdicts, cases }, DEFAULT_VERDICT_TABLE);

describe("readCriteriaStand", () => {
  it("holds with a pass on every criterion, from either source", () => {
    const whole = { result: { met: 2, total: 2, open: [] }, unreadIn: null, blocking: [] };
    expect(stand({ timeline: [ALL_HELD] })).toEqual(whole);
    expect(stand({ verdicts: [verdict("the cart is kept  30 days", "pass"), verdict("AC-2", "pass")] })).toEqual(whole);
  });

  it.each(["fail", "running", "unknown"] as const)("names a criterion that is %s", (result) => {
    expect(stand({ verdicts: [verdict("AC-1", "pass"), verdict("AC-2", result)] }).result).toEqual({ met: 1, total: 2, open: ["AC-2"] });
  });

  it("names a criterion nobody judged, from either source", () => {
    expect(stand({ verdicts: [verdict("AC-1", "pass")] }).result?.open).toEqual(["AC-2"]);
    expect(stand({ timeline: [table([["AC-1", "Held"]])] }).result?.open).toEqual(["AC-2"]);
  });

  it("never fills the server's verdicts with a table's", () => {
    expect(stand({ timeline: [ALL_HELD], verdicts: [verdict("AC-1", "pass")] }).result?.open).toEqual(["AC-2"]);
    expect(stand({ timeline: [ALL_HELD], verdicts: [verdict("AC-1", "unknown")] }).result?.open).toEqual(["AC-1", "AC-2"]);
  });

  it("asks a pass of what only the verdicts name", () => {
    const passed = [verdict("AC-1", "pass"), verdict("AC-2", "pass")];
    expect(stand({ verdicts: [...passed, verdict("Tests pass", "fail")] }).result).toEqual({ met: 2, total: 3, open: ["Tests pass"] });
    expect(stand({ spec: "", timeline: [table([["AC-7", "Not held"]])] }).result?.open).toEqual(["AC-7"]);
  });

  it("keeps the newest verdict of a criterion named in two ways", () => {
    const old = verdict("AC-1", "pass", { updated_at: "2026-01-01T00:00:00Z" });
    const rest = verdict("AC-2", "pass");
    expect(stand({ verdicts: [verdict("The cart is kept 30 days", "fail"), old, rest] }).result?.open).toEqual(["AC-1"]);
  });

  it("counts an agent's pass only", () => {
    expect(stand({ verdicts: [verdict("AC-1", "pass"), verdict("AC-2", "pass", { author_type: "member" })] }).result?.open).toEqual(["AC-2"]);
    expect(stand({ timeline: [table([["AC-1", "Held"], ["AC-2", "Held"]], "member")] }).result).toBeNull();
  });

  it("says nothing of what was not judged or cannot be read", () => {
    expect(stand({})).toEqual({ result: null, unreadIn: null, blocking: [] });
    const unclear = table([["AC-1", "Perhaps"]]);
    expect(stand({ timeline: [unclear] })).toEqual({ result: null, unreadIn: unclear.id, blocking: [] });
  });

  it("is blocked by a failed case that says so, whichever source judged the criteria", () => {
    const cases = [
      tried("Turn the tablet", { blocking: true }),
      tried("Two at once"),
      tried("Played again", { blocking: true, result: "pass" }),
      tried("The button is small", { kind: "annoyance", blocking: true }),
    ];
    expect(stand({ timeline: [ALL_HELD], cases })).toMatchObject({ result: { open: [] }, blocking: ["Turn the tablet"] });
    expect(stand({ verdicts: [verdict("AC-1", "pass"), verdict("AC-2", "pass")], cases }).blocking).toEqual(["Turn the tablet"]);
  });
});
