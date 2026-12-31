// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { PlanCard } from "@multica/core/projects/plan";
import { NO_PROJECT, pickTasks, sideState } from "./side-model";

const card = (number: number, over: Partial<{ group: string; ask: string | null; owner: object; project: string | null }> = {}) =>
  ({
    issue: { id: `i${number}`, number, project_id: over.project === undefined ? "p1" : over.project },
    group: over.group ?? "queued",
    ask: over.ask ?? null,
    owner: over.owner ?? { kind: "nobody" },
  }) as unknown as PlanCard;
const running = { group: "running", owner: { kind: "agent", agentId: "kit", started: true } };
const waiting = { group: "you", ask: "review" };
const known = new Set(["p1", "p2"]);

describe("the tasks under a project", () => {
  it("are only those that wait or run, waiting first", () => {
    const cards = [card(3, running), card(2), card(4, waiting), card(1, running), card(6, { ...waiting, project: "p2" })];
    expect(Object.fromEntries(pickTasks(cards, known, { limit: 3, running: true }))).toEqual({ p1: ["i4", "i1", "i3"], p2: ["i6"] });
  });

  it("leave out those that only run, unless asked for", () => {
    const both = card(5, { ...running, ask: "review" });
    const cards = [card(3, running), card(4, waiting), both, card(6, { ...running, project: "p2" })];
    expect(Object.fromEntries(pickTasks(cards, known, { limit: 3, running: false }))).toEqual({ p1: ["i4", "i5"] });
  });

  it("stop at the limit, none at all when it is zero", () => {
    const cards = Array.from({ length: 2000 }, (_, i) => card(i, running));
    expect(pickTasks(cards, known, { limit: 3, running: true }).get("p1")).toEqual(["i0", "i1", "i2"]);
    expect(pickTasks(cards, known, { limit: 0, running: true }).get("p1")).toEqual([]);
  });

  it("go under no project when theirs is not there", () => {
    const cards = [card(1, { ...waiting, project: null }), card(2, { ...waiting, project: "gone" })];
    expect(pickTasks(cards, known, { limit: 3, running: true }).get(NO_PROJECT)).toEqual(["i1", "i2"]);
  });

  it("name their state", () => {
    expect(sideState(card(1, { group: "no_spec" }))).toBe("backlog");
    expect(sideState(card(1, { group: "you" }))).toBe("waiting");
    expect(sideState(card(1, { group: "running" }))).toBe("working");
  });
});
