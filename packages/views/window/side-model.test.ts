// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { PlanCard } from "@multica/core/projects/plan";
import { sideCounts, sideRows, sideState, whoWorks } from "./side-model";

const card = (number: number, over: Partial<{ group: string; ask: string | null; owner: object; project: string | null; step: object }> = {}) =>
  ({
    issue: { id: `i${number}`, number, project_id: over.project === undefined ? "p1" : over.project, assignee_type: "member", assignee_id: "ada" },
    group: over.group ?? "queued",
    ask: over.ask ?? null,
    owner: over.owner ?? { kind: "nobody" },
    step: over.step ?? null,
  }) as unknown as PlanCard;
const running = { group: "running", owner: { kind: "agent", agentId: "kit", started: true } };
const projects = [{ id: "p1", title: "One" }, { id: "p2", title: "Two" }] as never[];

describe("sideRows", () => {
  const cards = [card(3), card(2, running), card(1, { group: "you", ask: "review" }), card(4, { project: null }), card(5, { project: "gone" }), card(6, { project: "p2" })];

  it("orders by project, then what waits, what runs and the rest", () => {
    expect(sideRows(cards, projects, "all", {}).map((row) => row.key)).toEqual(["p1", "i1", "i2", "i3", "p2", "i6", "none", "i4", "i5"]);
  });

  it("keeps only the header of a folded project", () => {
    const rows = sideRows(cards, projects, "all", { p1: true });
    expect(rows.map((row) => row.key)).toEqual(["p1", "p2", "i6", "none", "i4", "i5"]);
    expect(rows[0]).toMatchObject({ folded: true, working: 1 });
  });

  it("filters, and counts what each filter holds", () => {
    expect(sideRows(cards, projects, "waiting", {}).map((row) => row.key)).toEqual(["p1", "i1"]);
    expect(sideRows(cards, projects, "working", {}).map((row) => row.key)).toEqual(["p1", "i2"]);
    expect(sideCounts(cards)).toEqual({ all: 6, working: 1, waiting: 1 });
  });

  it("names the state and who works", () => {
    expect(sideState(card(1, { group: "no_spec" }))).toBe("backlog");
    expect(sideState(card(1, { group: "you" }))).toBe("waiting");
    expect(whoWorks(card(1, running))).toEqual({ type: "agent", id: "kit" });
    expect(whoWorks(card(1, { step: { handler: { type: "agent", id: "quinn" } } }))).toEqual({ type: "agent", id: "quinn" });
    expect(whoWorks(card(1, { step: { handler: { type: "none" } } }))).toEqual({ type: "member", id: "ada" });
  });
});
