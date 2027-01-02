// @vitest-environment jsdom

import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@multica/core/types";
import { renderWithI18n } from "../test/i18n";
import { ProjectPipelineControl } from "./project-pipeline-control";

const { save, rights } = vi.hoisted(() => ({
  save: vi.fn(() => Promise.resolve()),
  rights: { manage: true },
}));

vi.mock("@multica/core/api", () => ({ clientErrorMessage: () => null }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("./permissions", () => ({ useWorkflowPermissions: () => ({ canManageProject: rights.manage }) }));
vi.mock("@multica/core/issue-workflows", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/issue-workflows")>()),
  useIssueWorkflows: () => ({
    workflows: [
      { id: "plain", name: "Plain", steps: [{ status_key: "todo" }] },
      { id: "line", name: "Line", steps: [{ status_key: "build", child_workflow_id: "plain" }] },
    ],
  }),
  useSetProjectPipeline: () => ({ mutateAsync: save, isPending: false }),
}));

const project = (pipeline: string | null) => ({ id: "p-1", pipeline_workflow_id: pipeline }) as Project;

afterEach(() => {
  cleanup();
  save.mockClear();
  rights.manage = true;
});

describe("ProjectPipelineControl", () => {
  it("offers only workflows with a studio, and saves the choice", async () => {
    renderWithI18n(<ProjectPipelineControl project={project(null)} />);
    fireEvent.click(screen.getByRole("button", { name: "Pipeline: None" }));
    expect(screen.queryByRole("menuitem", { name: "Plain" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Line" }));
    expect(save).toHaveBeenCalledWith({ projectId: "p-1", workflowId: "line" });
  });

  it("clears the pipeline", async () => {
    renderWithI18n(<ProjectPipelineControl project={project("line")} />);
    fireEvent.click(screen.getByRole("button", { name: "Pipeline: Line" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "None" }));
    expect(save).toHaveBeenCalledWith({ projectId: "p-1", workflowId: null });
  });

  it("is read only without the right to switch workflows", () => {
    rights.manage = false;
    renderWithI18n(<ProjectPipelineControl project={project("line")} />);
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  });
});
