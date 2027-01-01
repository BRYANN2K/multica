// @vitest-environment node
import { describe, expect, it } from "vitest";
import { IssueWorkflowSchema } from "../api/schemas";
import { STEP_VIEWS, stepView } from "./step-view";

describe("stepView", () => {
  it.each(STEP_VIEWS)("shows what the step is set to: %s", (kind) => {
    expect(stepView(kind, { openPull: true })).toBe(kind);
    expect(stepView(kind, { openPull: false, past: true })).toBe(kind);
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
  const read = (view: unknown) =>
    IssueWorkflowSchema.parse({
      id: "wf",
      workspace_id: "ws",
      name: "Flow",
      project_ids: [],
      created_at: "",
      updated_at: "",
      steps: [{ status_key: "one", view }],
    }).steps[0];

  it("keeps a view this build does not know, and drops one that is not a word", () => {
    expect(read("hologram")).toMatchObject({ view: "hologram" });
    expect(read(7)).toMatchObject({ status_key: "one" });
    expect(read(7)?.view).toBeUndefined();
    expect(read(undefined)?.view).toBeUndefined();
  });
});
