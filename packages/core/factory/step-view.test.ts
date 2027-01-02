// @vitest-environment node
import { describe, expect, it } from "vitest";
import { IssueWorkflowSchema } from "../api/schemas";
import { followsCanvas, STEP_VIEWS, stepView } from "./step-view";

describe("stepView", () => {
  it.each(STEP_VIEWS)("shows what the step is set to: %s", (kind) => {
    expect(stepView(kind, { openPull: true })).toBe(kind);
    expect(stepView(kind, { openPull: false, past: true })).toBe(kind);
  });

  it("includes canvas in the known step views", () => {
    expect(STEP_VIEWS).toContain("canvas");
  });

  it("shows the document for a kind of a newer server, whatever the task holds", () => {
    expect(stepView("hologram", { openPull: true })).toBe("document");
  });

  it("without a setting opens the review only for an open pull request, now", () => {
    expect(stepView(undefined, { openPull: false })).toBe("document");
    expect(stepView("", { openPull: true })).toBe("review");
    expect(stepView(undefined, { openPull: true, past: true })).toBe("document");
  });

  it("without a setting shows a task laid out as a dossier as one", () => {
    expect(stepView(undefined, { openPull: false, dossier: true })).toBe("dossier");
    expect(stepView(undefined, { openPull: false, past: true, dossier: true })).toBe("dossier");
    expect(stepView(undefined, { openPull: true, dossier: true })).toBe("review");
    expect(stepView("criteria", { openPull: false, dossier: true })).toBe("criteria");
  });
});

describe("a workflow as the server answers it", () => {
  const read = (view: unknown, optional?: unknown) =>
    IssueWorkflowSchema.parse({
      id: "wf",
      workspace_id: "ws",
      name: "Flow",
      project_ids: [],
      created_at: "",
      updated_at: "",
      steps: [{ status_key: "one", view, optional }],
    }).steps[0];

  it("keeps a view this build does not know, and drops one that is not a word", () => {
    expect(read("hologram")).toMatchObject({ view: "hologram" });
    expect(read(7)).toMatchObject({ status_key: "one" });
    expect(read(7)?.view).toBeUndefined();
    expect(read(undefined)?.view).toBeUndefined();
  });

  it("reads whether a person's step is only for the tasks sent there", () => {
    expect(read("", true)).toMatchObject({ optional: true });
    expect(read("", undefined)?.optional).toBeUndefined();
    expect(read("", "often")).toMatchObject({ status_key: "one" });
    expect(read("", "often")?.optional).toBeUndefined();
  });

  it("reads the words for people of a step and of a lane, and drops what is not words", () => {
    const parse = (condition: unknown, note: unknown) =>
      IssueWorkflowSchema.parse({
        id: "wf",
        workspace_id: "ws",
        name: "Flow",
        project_ids: [],
        created_at: "",
        updated_at: "",
        steps: [{ status_key: "one", condition }],
        lanes: [{ key: "full", name: "Full", note }],
      });
    expect(parse("when needed", "for people")).toMatchObject({
      steps: [{ condition: "when needed" }],
      lanes: [{ note: "for people" }],
    });
    expect(parse(3, 4)).toMatchObject({ steps: [{ status_key: "one" }], lanes: [{ key: "full" }] });
  });
});

describe("followsCanvas", () => {
  const steps = [{ status_key: "p" }, { status_key: "q", view: "canvas" }, { status_key: "r", view: "document" }, { status_key: "s" }];

  it("is true for every step after the canvas, whatever its name or number", () => {
    expect(steps.map((step) => followsCanvas(steps, step.status_key))).toEqual([false, false, true, true]);
    expect(followsCanvas([{ status_key: "z", view: "canvas" }, { status_key: "a" }], "a")).toBe(true);
  });

  it("is false without a canvas step, or for a step the workflow does not have", () => {
    expect(followsCanvas([{ status_key: "p" }, { status_key: "q", view: "preview" }], "q")).toBe(false);
    expect(followsCanvas(steps, "gone")).toBe(false);
  });
});
