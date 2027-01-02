// @vitest-environment node
/** The data made to break the factory: any size, any script, anything deleted. */

import { describe, expect, it } from "vitest";
import {
  addStep,
  blankStep,
  changes,
  documentOf,
  draftOf,
  emptyDraft,
  freeName,
  moveStep,
  pathOf,
  problems,
  push,
  redo,
  removeStep,
  startHistory,
  undo,
  writeOf,
} from "./draft";
import { actorOf, fixtureWorkflow, NAMES, statusOf, WORDS } from "./fixtures";
import { heapCapacity, heapOf } from "./heap";
import { historyOf } from "./history";
import { layoutFactory, textWidth } from "./layout";
import { measuresOf } from "./measures";
import { buildModel, laneLetters, lanePath } from "./model";
import { draftFromText } from "./text";

const model = (o: Parameters<typeof fixtureWorkflow>[0], missing: { statuses?: string[]; actors?: string[] } = {}) =>
  buildModel(fixtureWorkflow(o), statusOf([], missing.statuses), actorOf(missing.actors), WORDS);

describe("any size", () => {
  it.each([0, 1, 3, 12, 50])("builds %i steps with one line out of each", (steps) => {
    const m = model({ steps });
    expect(m.path).toHaveLength(steps);
    expect(m.done?.key).toBe("done");
    expect(m.edges.filter((e) => e.kind === "next")).toHaveLength(steps);
  });

  it("has nothing to draw, and does not fail, without any step or status", () => {
    const m = buildModel({ steps: [], lanes: [], zones: [] }, statusOf(), actorOf(), WORDS);
    expect(m.path).toEqual([]);
    expect(layoutFactory({ width: 900, steps: [], zones: [], edges: [] }).nodes).toEqual([]);
  });

  it("draws every zone of one step and one zone of twenty", () => {
    expect(model({ steps: 8, zones: [1, 1, 1, 1, 1, 1, 1] }).zones).toHaveLength(7);
    const big = model({ steps: 24, zones: [20] });
    expect(big.path.filter((s) => s.zoneKey === "z0")).toHaveLength(20);
  });
});

describe("any name", () => {
  it.each(Object.entries(NAMES))("keeps the %s name whole in the model", (_key, name) => {
    const m = buildModel(fixtureWorkflow({ steps: 2 }), statusOf([name, name]), actorOf(), WORDS);
    expect(m.path[1]!.status.name).toBe(name);
  });

  it("gives short lane letters in any script, and distinct ones for names that start alike", () => {
    expect(laneLetters([{ key: "a", name: "急ぎ" }, { key: "b", name: "مراجعة" }])).toEqual({ a: "急", b: "م" });
    const alike = laneLetters([{ key: "a", name: "Urgent" }, { key: "b", name: "Urgence" }, { key: "c", name: "Urgence" }]);
    expect(new Set(Object.values(alike)).size).toBe(3);
    expect(laneLetters([{ key: "a", name: "Repair", letter: "M" }, { key: "b", name: "Audit" }])).toEqual({ a: "M", b: "A" });
    expect(laneLetters([{ key: "a", name: "" }])).toEqual({ a: "A" });
    expect(laneLetters([{ key: "a", name: "Lane 1" }, { key: "b", name: "Lane 2" }])).toEqual({ a: "L1", b: "L2" });
  });

  it("counts a wide script as wider when it places a zone title", () => {
    expect(textWidth("受け入れ")).toBeGreaterThan(textWidth("test"));
  });
});

describe("lanes and lines", () => {
  it("draws one skip line for two lanes that skip the same steps", () => {
    const m = model({ steps: 6, lanes: 3, skip: { 2: ["l0", "l1"], 3: ["l0", "l1"] } });
    const skips = m.edges.filter((e) => e.kind === "skip");
    expect(skips).toEqual([{ from: "s1", to: "s4", kind: "skip", label: "E N" }]);
    expect(lanePath(m, "l0")).toEqual(["todo", "s1", "s4", "s5", "done"]);
    expect(lanePath(m, "l2")).toEqual(["todo", "s1", "s2", "s3", "s4", "s5", "done"]);
  });

  it("draws a return from the last step to the first", () => {
    const m = model({ steps: 12, back: [[11, 0]] });
    expect(m.edges).toContainEqual({ from: "s11", to: "todo", kind: "back", label: undefined });
  });

  it("names lanes on a card only where the path splits", () => {
    const m = model({ steps: 9, lanes: 2, zones: [3], skip: { 2: ["l0"] } });
    expect(m.path.map((s) => !!s.showsLanes)).toEqual([false, true, true, true, false, false, false, false, false]);
  });
});

describe("things deleted since the workflow was saved", () => {
  it("marks a deleted status and a deleted agent, and drops lines to steps that are gone", () => {
    const workflow = fixtureWorkflow({ steps: 4 });
    const step = workflow.steps.find((s) => s.status_key === "s1")!;
    step.zone_key = "nowhere";
    step.lane_keys = ["ghost"];
    step.back_status_key = "vanished";
    step.next_status_key = "also_gone";
    const m = buildModel(workflow, statusOf([], ["s2"]), actorOf(["a1"]), WORDS);
    const found = m.path.find((s) => s.key === "s1")!;
    expect(found.zoneKey).toBeUndefined();
    expect(found.lanes).toEqual([]);
    expect(found.backKey).toBe("");
    expect(found.nextKey).toBe("s2");
    expect(found.actor?.missing).toBe(true);
    expect(m.path.find((s) => s.key === "s2")!.status.missing).toBe(true);
    expect(m.edges.every((e) => e.to !== "vanished" && e.to !== "also_gone")).toBe(true);
  });

  it("drops the lines that pointed at a step the editor removes", () => {
    const draft = draftOf(fixtureWorkflow({ steps: 4, back: [[3, 1]] }));
    const next = removeStep(draft, "s1");
    expect(next.steps.find((s) => s.status_key === "s3")!.back_status_key).toBeUndefined();
  });
});

describe("tasks by the thousand", () => {
  const states = (n: number) => ({ idle: n });

  it.each([
    [0, 0, 1],
    [1, 1, 1],
    [300, 30, 10],
    [20_000, 20, 1000],
  ])("draws %i tasks as %i squares of %i", (tasks, squares, unit) => {
    const heap = heapOf(states(tasks), heapCapacity(232, 2));
    expect(heap.total).toBe(tasks);
    expect(heap.squares).toHaveLength(squares);
    expect(heap.unit).toBe(unit);
  });

  it("never rounds away the one failed task among thousands", () => {
    expect(heapOf({ idle: 19_999, failed: 1 }, 40).squares).toContain("failed");
  });

  it("measures a factory nobody walked without inventing numbers", () => {
    const measures = measuresOf(model({ steps: 3 }), null);
    expect(measures.total).toBeNull();
    expect(measures.longestWait).toBeNull();
    expect(measures.mostReturns).toBeNull();
  });

  it("points at no longest wait when every wait is under a second", () => {
    const factory = model({ steps: 3 });
    const waiting = factory.path[0]!;
    waiting.step = { ...waiting.step, handler: { type: "creator" } };
    const live = { steps: [{ status_key: waiting.key, passages: 2, returns: 0, median_seconds: 0.3, by_state: { waits: 0 } }] };
    expect(measuresOf(factory, live as unknown as Parameters<typeof measuresOf>[1]).longestWait).toBeNull();
  });

  it("reads a task with no history as entered when it was made", () => {
    const history = historyOf([], { status: "s1", created_at: "2026-01-01T00:00:00Z" }, ["todo", "s1"], Date.parse("2026-01-01T00:01:00Z"));
    expect(history.steps.get("s1")?.seconds).toBe(60);
  });
});

describe("editing", () => {
  const draft = () => draftOf(fixtureWorkflow({ steps: 5 }));

  it("moves a step, undoes it and does it again", () => {
    const start = draft();
    const moved = moveStep(start, "s3", 1);
    expect(pathOf(moved).map((s) => s.status_key)).toEqual(["todo", "s3", "s1", "s2", "s4"]);
    expect(changes(start, moved)).toEqual([{ kind: "step_moved", key: "s3" }]);
    const history = undo(push(startHistory(start), moved));
    expect(history.present).toBe(start);
    expect(redo(history).present).toBe(moved);
  });

  it("keeps a step's quick replies, one a line, and clears them by saying none", () => {
    const saved = fixtureWorkflow({ steps: 3 });
    saved.steps.find((s) => s.status_key === "s1")!.replies = ["Show me"];
    const start = draftOf(saved);
    const typed = (replies: string[]) => ({ ...start, steps: start.steps.map((s) => (s.status_key === "s1" ? { ...s, replies } : s)) });
    expect(changes(start, typed(["Show me ", ""]))).toEqual([]);
    expect(changes(start, typed(["Show me", "Stop"]))).toEqual([{ kind: "replies", key: "s1" }]);
    expect(writeOf(typed([" Show me", "Show me", "Stop", ""])).steps).toContainEqual(expect.objectContaining({ status_key: "s1", replies: ["Show me", "Stop"] }));
    expect(writeOf(typed([])).steps).toContainEqual(expect.objectContaining({ status_key: "s1", replies: [] }));
  });

  it("names a step in its workflow only, keeps the name when nothing else changed, and clears it", () => {
    const saved = fixtureWorkflow({ steps: 3 });
    saved.steps.find((s) => s.status_key === "s1")!.name = "First look";
    const start = draftOf(saved);
    expect(changes(start, draftOf(saved))).toEqual([]);
    expect(writeOf(start).steps).toContainEqual(expect.objectContaining({ status_key: "s1", name: "First look" }));
    const cleared = { ...start, steps: start.steps.map((s) => (s.status_key === "s1" ? { ...s, name: "" } : s)) };
    expect(changes(start, cleared)).toEqual([{ kind: "own_name", key: "s1" }]);
    // Said as empty: left out, the server would keep the old one.
    expect(writeOf(cleared).steps).toContainEqual(expect.objectContaining({ status_key: "s1", name: "" }));
  });

  it("never moves a step before the first one, or a fixed status at all", () => {
    expect(pathOf(moveStep(draft(), "s3", 0))[0]!.status_key).toBe("todo");
    const start = draft();
    expect(moveStep(start, "done", 1)).toBe(start);
  });

  it("writes a factory from text in any script, and says what it could not read", () => {
    const written = draftFromText(`# ${NAMES.japanese}\n${NAMES.arabic} : moi\n${"x".repeat(80)} : Inconnu`, "F", {
      nobody: ["personne"],
      me: ["moi"],
      lead: ["responsable"],
      author: "user-1",
      actors: [],
      statuses: [],
    });
    const steps = pathOf(written.draft);
    expect(steps.map((s) => s.new_status?.name)).toEqual([undefined, NAMES.arabic, "x".repeat(64)]);
    expect(steps[1]!.handler).toEqual({ type: "member", id: "user-1" });
    expect(written.unknown).toEqual(["Inconnu"]);
    expect(written.cut).toEqual(["x".repeat(64)]);
    expect(written.draft.zones[0]!.name).toBe(NAMES.japanese);
  });

  it("keeps a blank factory to the three required statuses", () => {
    expect(emptyDraft().steps.map((s) => s.status_key)).toEqual(["todo", "done", "cancelled"]);
  });
});

describe("a status that does not exist yet", () => {
  it("stays in the server draft with the lines that name it", () => {
    const agent = { type: "agent" as const, id: "a1" };
    let draft = addStep(emptyDraft("Delivery"), blankStep("new:1", { new_status: { name: "QA" }, handler: agent }), 1);
    draft = addStep(draft, blankStep("in_progress", { handler: agent, next_status_key: "new:1" }), 1);

    const sent = documentOf(draft).steps;
    expect(sent.find((s) => s.status_key === "new:1")?.new_status).toEqual({ name: "QA" });
    expect(sent.find((s) => s.status_key === "in_progress")?.next_status_key).toBe("new:1");

    // A direct save has no placeholder: the server creates the status from its name.
    const steps = writeOf(draft).steps ?? [];
    const keyOf = (s: (typeof steps)[number]) => ("status_key" in s ? s.status_key : undefined);
    expect(steps.some((s) => keyOf(s) === "new:1")).toBe(false);
    expect(steps.find((s) => keyOf(s) === "in_progress")?.next_status_key).toBeUndefined();
  });
});

describe("a second factory from the same words", () => {
  it("takes the first free name", () => {
    expect(freeName("New factory", [])).toBe("New factory");
    expect(freeName("New factory", ["new factory", "New factory 2"])).toBe("New factory 3");
    expect(freeName("", ["x"])).toBe("");
  });

  it("says a taken name before the server refuses it", () => {
    const found = problems(emptyDraft(" Delivery "), true, new Set(), new Set(["delivery"]));
    expect(found).toEqual([{ kind: "name_taken", name: "Delivery" }]);
  });
});

describe("what a written factory is called", () => {
  const context = { nobody: [], me: [], lead: [], author: null, actors: [], statuses: [] };

  it("takes the words of the request, not a stock name", () => {
    expect(draftFromText("Écrire\nRelire\nPublier", "New factory", context).draft.name).toBe("Écrire → Publier");
    expect(draftFromText("Trier", "New factory", context).draft.name).toBe("Trier");
    expect(draftFromText("", "New factory", context).draft.name).toBe("New factory");
  });
});
