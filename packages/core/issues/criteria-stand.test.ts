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

  it("gives a person the last word, on either source", () => {
    const own = (criterion: string, result: IssueVerdict["result"]) => verdict(criterion, result, { author_type: "member" });
    // The agent's are the source: a person passes the line that was open.
    expect(stand({ verdicts: [verdict("AC-1", "pass"), own("AC-2", "pass")] }).result?.open).toEqual([]);
    expect(stand({ verdicts: [verdict("AC-1", "pass"), own("AC-2", "fail")] }).result?.open).toEqual(["AC-2"]);
    // The tables are the source: only the person's line changes.
    const half = [table([["AC-1", "Held"], ["AC-2", "Not held"]])];
    expect(stand({ timeline: half, verdicts: [own("The date is shown", "pass")] }).result).toEqual({ met: 2, total: 2, open: [] });
    expect(stand({ timeline: half, verdicts: [own("AC-1", "pass")] }).result?.open).toEqual(["AC-2"]);
    expect(stand({ timeline: [ALL_HELD], verdicts: [own("AC-1", "fail")] }).result?.open).toEqual(["AC-1"]);
    expect(stand({ timeline: [ALL_HELD], verdicts: [own("Tests pass", "fail")] }).result?.open).toEqual(["Tests pass"]);
  });

  it("leaves the table's verdict once a person takes theirs back", () => {
    const back = (criterion: string) => verdict(criterion, "unknown", { author_type: "member" });
    expect(stand({ timeline: [ALL_HELD], verdicts: [back("AC-1"), back("Tests pass")] }).result).toEqual({ met: 2, total: 2, open: [] });
    expect(stand({ timeline: [table([["AC-1", "Held"], ["AC-2", "Not held"]])], verdicts: [back("AC-2")] }).result?.open).toEqual(["AC-2"]);
    expect(stand({ verdicts: [back("AC-1")] }).result).toBeNull();
  });

  it("does not take a person's pass for the whole of a list it cannot read", () => {
    const unclear = [table([["AC-1", "Perhaps"]])];
    const own = verdict("AC-1", "pass", { author_type: "member" });
    expect(stand({ spec: "", timeline: unclear, verdicts: [own] }).result).toBeNull();
    expect(stand({ timeline: unclear, verdicts: [own] }).result?.open).toEqual(["AC-2"]);
  });

  it("reads the tables of agents only", () => {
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
