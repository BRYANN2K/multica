// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FactoryWorkflow, Issue } from "../types";
import { byAdvance, hereMarks, lineageByColumn, otherMarks, pipelineStudios, taskWorkflow, trackColumns, trackPlace } from "./tracks";

// A workspace whose studios, steps and lanes are named in another language and
// come in another number and order.
const workflow = (id: string, steps: string[], more: Partial<FactoryWorkflow> = {}): FactoryWorkflow =>
  ({
    id,
    is_default: false,
    steps: steps.map((status_key) => ({ status_key, handler: { type: "none" }, instructions: "" })),
    ...more,
  }) as unknown as FactoryWorkflow;

const pipelineOf = (children: string[]): FactoryWorkflow =>
  ({
    ...workflow("chaine", []),
    steps: children.map((id, i) => ({ status_key: `atelier-${i + 1}`, child_workflow_id: id, handler: { type: "none" }, instructions: "" })),
  }) as unknown as FactoryWorkflow;

const issue = (id: string, patch: Partial<Issue> = {}): Issue =>
  ({ id, number: Number(id.replace(/\D/g, "")), status: "ebauche", parent_issue_id: null, lane_key: null, workflow_id: null, ...patch }) as Issue;

const project = { workflow_id: "atelier", pipeline_workflow_id: "chaine" };

describe("the columns of a pipeline", () => {
  it.each([1, 2, 7])("gives one column to each of %i studios, in the pipeline's order", (count) => {
    const ids = Array.from({ length: count }, (_, i) => `salle-${count - i}`);
    const workflows = [...ids.map((id) => workflow(id, ["debut", "fin"])), pipelineOf(ids)];
    const columns = trackColumns(workflows, { ...project, workflow_id: ids[0]! }, []);
    expect(columns.map((c) => c.workflow!.id)).toEqual(ids);
    expect(columns.every((c) => c.studio)).toBe(true);
    expect(pipelineStudios(workflows, project).map((s) => s.key)).toEqual(ids.map((_, i) => `atelier-${i + 1}`));
  });

  it("shows the one workflow of a project without a pipeline", () => {
    const workflows = [workflow("atelier", ["a", "b"]), workflow("defaut", ["a"], { is_default: true })];
    const columns = trackColumns(workflows, { workflow_id: "atelier", pipeline_workflow_id: null }, [issue("t1")]);
    expect(columns).toEqual([{ key: "", workflow: workflows[0], studio: false }]);
  });

  it("adds a column for the tasks that sit in no studio", () => {
    const workflows = [workflow("peinture", ["a"]), workflow("ailleurs", ["a"]), pipelineOf(["peinture"])];
    const columns = trackColumns(workflows, project, [issue("t1", { workflow_id: "ailleurs" })]);
    expect(columns.map((c) => [c.workflow?.id ?? null, c.studio])).toEqual([
      ["peinture", true],
      [null, false],
    ]);
    expect(trackPlace(columns, workflows[1]!, "a")).toMatchObject({ column: 1, position: 0 });
  });

  it("ignores a pipeline step whose workflow is gone", () => {
    const workflows = [workflow("peinture", ["a"]), pipelineOf(["disparu", "peinture"])];
    expect(trackColumns(workflows, project, []).map((c) => c.key)).toEqual(["atelier-2"]);
  });

  it("takes a task's own workflow before its project's", () => {
    const workflows = [workflow("peinture", []), workflow("gravure", []), workflow("defaut", [], { is_default: true })];
    expect(taskWorkflow(workflows, { workflow_id: "peinture" }, { workflow_id: "gravure" })!.id).toBe("gravure");
    expect(taskWorkflow(workflows, { workflow_id: "peinture" }, {})!.id).toBe("peinture");
    expect(taskWorkflow(workflows, { workflow_id: "disparu" }, {})!.id).toBe("defaut");
  });
});

describe("the order of the tracks", () => {
  it("puts the most advanced first: by studio, then step, then number", () => {
    const first = workflow("esquisse", ["a", "b", "c"]);
    const second = workflow("cuisson", ["x", "y"]);
    const columns = trackColumns([first, second, pipelineOf(["esquisse", "cuisson"])], { ...project, workflow_id: "esquisse" }, []);
    const rows = [
      { number: 1, place: trackPlace(columns, first, "c") },
      { number: 2, place: trackPlace(columns, second, "x") },
      { number: 3, place: trackPlace(columns, first, "backlog") },
      { number: 4, place: trackPlace(columns, second, "y") },
      { number: 5, place: trackPlace(columns, second, "x") },
    ];
    expect(rows.sort(byAdvance(columns)).map((r) => r.number)).toEqual([4, 2, 5, 1, 3]);
  });
});

describe("the marks", () => {
  const studio = workflow("cuisson", ["tri", "four", "emaux", "retrait", "backlog"], {
    lanes: [
      { key: "longue", name: "Longue" },
      { key: "courte", name: "Courte" },
    ],
    default_lane_key: "longue",
  });
  studio.steps[1]!.lane_keys = ["longue"];

  it("marks passed, current, to come and skipped by the lane", () => {
    expect(hereMarks(studio, { status: "emaux", laneKey: "courte" }).map((m) => m.state)).toEqual(["passed", "skipped", "current", "upcoming"]);
    expect(hereMarks(studio, { status: "four", waiting: true }).map((m) => m.state)).toEqual(["passed", "waiting", "upcoming", "upcoming"]);
  });

  it("puts a status beside the path first", () => {
    expect(hereMarks(studio, { status: "backlog" })[0]).toEqual({ key: "backlog", state: "current" });
  });

  it("says nothing of a studio the task passed without a linked task", () => {
    expect(otherMarks(studio, "before", "courte", null).map((m) => m.state)).toEqual(["unknown", "unknown", "unknown", "unknown"]);
  });

  it("shows what the linked task did there", () => {
    expect(otherMarks(studio, "before", null, { status: "done", lane_key: "courte", done: true }).map((m) => m.state)).toEqual([
      "passed",
      "skipped",
      "passed",
      "passed",
    ]);
    expect(otherMarks(studio, "before", null, { status: "emaux", lane_key: null, done: false }).map((m) => m.state)).toEqual([
      "passed",
      "passed",
      "upcoming",
      "upcoming",
    ]);
  });

  it("skips ahead only what the task's own lane skips", () => {
    expect(otherMarks(studio, "after", "courte", null).map((m) => m.state)).toEqual(["upcoming", "skipped", "upcoming", "upcoming"]);
    // Not a lane of this workflow: nothing is guessed.
    expect(otherMarks(studio, "after", "ailleurs", null).map((m) => m.state)).toEqual(["upcoming", "upcoming", "upcoming", "upcoming"]);
  });
});

describe("the links between tasks", () => {
  it("follows the task it was continued from, then its parent, to each earlier studio", () => {
    const byId = new Map(
      [
        issue("t1", { workflow_id: "a" }),
        issue("t2", { workflow_id: "b", parent_issue_id: "t1" }),
        issue("t3", { workflow_id: "c", parent_issue_id: "t9" }),
      ].map((i) => [i.id, i]),
    );
    const columnOf = (task: Issue) => ["a", "b", "c"].indexOf(task.workflow_id!);
    const found = lineageByColumn(byId.get("t3")!, 2, byId, new Map([["t3", "t2"]]), columnOf);
    expect([...found].map(([column, task]) => [column, task.id])).toEqual([
      [1, "t2"],
      [0, "t1"],
    ]);
  });

  it("stops on a loop and on a task that is gone", () => {
    const byId = new Map([issue("t1", { parent_issue_id: "t2" }), issue("t2", { parent_issue_id: "t1" })].map((i) => [i.id, i]));
    expect(lineageByColumn(byId.get("t1")!, 3, byId, new Map(), () => 0).size).toBe(1);
    expect(lineageByColumn(issue("t3", { parent_issue_id: "t9" }), 3, byId, new Map(), () => 0).size).toBe(0);
  });
});
