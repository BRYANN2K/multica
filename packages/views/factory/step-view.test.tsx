// @vitest-environment jsdom
/** The view a step opens with: kept by the editor, and by a draft that never shows it. */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IssueWorkflowSchema } from "@multica/core/api/schemas";
import type { FactoryWorkflow } from "@multica/core/types";
import { getTestResources } from "../test/i18n";
import { FixtureWorkspace } from "../window/task-view/fixture-workspace";
import { fixtureApi, fixtureData } from "../window/task-view/fixtures";
import { changes, draftOf, writeOf } from "./draft";
import type { FactoryStepModel, StatusInfo } from "./model";
import { StepEditor } from "./step-editor";

afterEach(cleanup);

/** As the server answers it, read the way an installed app reads it. */
const workflow = (view?: string) =>
  IssueWorkflowSchema.parse({
    id: "wf-1",
    workspace_id: "ws",
    name: "Flow",
    project_ids: [],
    created_at: "2027-01-01T00:00:00Z",
    updated_at: "2027-01-01T00:00:00Z",
    steps: [{ status_key: "todo" }, { status_key: "shape", ...(view === undefined ? {} : { view }) }, { status_key: "done" }],
  }) as unknown as FactoryWorkflow;

const written = (view?: string) => writeOf(draftOf(workflow(view))).steps?.find((s) => "status_key" in s && s.status_key === "shape");

describe("a save", () => {
  it.each(["criteria", "hologram"])("sends back the %s view it read, known or not", (view) => {
    expect(written(view)).toMatchObject({ view });
  });

  it("names an empty view for a step that has none, which clears it", () => {
    expect(written()).toMatchObject({ view: "" });
  });

  it("counts a changed view as a change of the draft", () => {
    expect(changes(draftOf(workflow("criteria")), draftOf(workflow("review")))).toContainEqual({ kind: "view", key: "shape" });
    expect(changes(draftOf(workflow()), draftOf(workflow("")))).toEqual([]);
  });
});

function editor(view: string | undefined, canEdit = true) {
  const draft = draftOf(workflow(view));
  const step = draft.steps.find((s) => s.status_key === "shape")!;
  const edit = vi.fn();
  render(
    <FixtureWorkspace api={fixtureApi(fixtureData())} locale="en" resources={getTestResources()}>
      <StepEditor
        draft={draft}
        step={step}
        model={{ status: { name: "Shape", color: "#3b82f6", icon: null, category: "started" }, lanes: [] } as unknown as FactoryStepModel}
        status={{ name: "Shape", color: "#3b82f6", icon: null, category: "started" } as StatusInfo}
        edit={edit}
        canEdit={canEdit}
        workflowId="wf-1"
        workflows={[]}
        others={[]}
        nameOf={(key) => key}
        taskCount={0}
        onReplaced={() => {}}
        onDelete={() => {}}
        onNudge={() => {}}
      />
    </FixtureWorkspace>,
  );
  return { edit, draft, select: () => screen.getByRole("combobox", { name: "What the centre shows" }) };
}

describe("the step editor", () => {
  it("offers the default and every kind, and writes the one picked", async () => {
    const { select, edit, draft } = editor(undefined);
    expect(select().textContent).toContain("Default");
    fireEvent.click(select());
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Default",
      "Document",
      "Changes",
      "Criteria",
      "Preview",
      "Review",
      "Release",
      "Dossier",
      "Design canvas",
    ]);
    await userEvent.click(screen.getByRole("option", { name: "Criteria" }));
    const next = edit.mock.calls.at(-1)?.[0](draft);
    expect(next.steps.find((s: { status_key: string }) => s.status_key === "shape").view).toBe("criteria");
  });

  it("keeps a newer server's kind chosen", () => {
    expect(editor("hologram").select().textContent).toContain("Unknown view (hologram)");
  });

  it("cannot be changed by someone who may not edit the workflow", () => {
    expect(editor("review", false).select()).toHaveProperty("disabled", true);
  });
});
