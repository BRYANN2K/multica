// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithI18n } from "../../test/i18n";

const createMock = vi.fn().mockResolvedValue({});
const updateMock = vi.fn().mockResolvedValue({});
const deleteMock = vi.fn().mockResolvedValue(undefined);
let resources: unknown[] = [];

const CANVAS = {
  id: "res-1",
  project_id: "p1",
  workspace_id: "workspace-1",
  resource_type: "design_canvas",
  resource_ref: { url: "https://design.example.com/c/ab-C_1", workflow_id: "w1" },
  label: null,
  position: 0,
  created_at: "2026-09-19T00:00:00Z",
  created_by: "u1",
};

vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-query")>(),
  useQuery: (options: { queryKey?: unknown[] }) => {
    const key = options?.queryKey?.[0];
    if (key === "project-resources") return { data: resources };
    if (key === "issue-workflows") return { data: [{ id: "w1", name: "Screen studio" }] };
    return { data: [] };
  },
}));

vi.mock("@multica/core/projects", () => ({
  projectResourcesOptions: () => ({ queryKey: ["project-resources"] }),
  useCreateProjectResource: () => ({ mutateAsync: createMock, isPending: false }),
  useUpdateProjectResource: () => ({ mutateAsync: updateMock }),
  useDeleteProjectResource: () => ({ mutateAsync: deleteMock, isPending: false }),
}));

vi.mock("@multica/core/issue-workflows", () => ({
  issueWorkflowListOptions: () => ({ queryKey: ["issue-workflows"] }),
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "workspace-1" }));
vi.mock("@multica/core/paths", () => ({ useCurrentWorkspace: () => ({ repos: [] }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ProjectResourcesSection } from "./project-resources-section";

const field = () => screen.getByLabelText("Canvas URL");

async function openRowMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Actions for Design canvas" }));
}

describe("project design canvas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resources = [];
  });

  it("adds a canvas once the address is a canvas address", async () => {
    renderWithI18n(<ProjectResourcesSection projectId="p1" />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Design canvas/ }));

    fireEvent.change(await screen.findByLabelText("Canvas URL"), {
      target: { value: "https://design.example.com/c/a/proto" },
    });
    expect(screen.getByRole("button", { name: "Add canvas" })).toBeDisabled();

    fireEvent.change(field(), { target: { value: "https://design.example.com/c/ab-C_1?frame=f1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add canvas" }));

    await waitFor(() =>
      expect(createMock).toHaveBeenCalledWith({
        resource_type: "design_canvas",
        resource_ref: { url: "https://design.example.com/c/ab-C_1?frame=f1", workflow_id: undefined },
      }),
    );
  });

  it("shows the studio and saves an edit without dropping it", async () => {
    resources = [CANVAS];
    renderWithI18n(<ProjectResourcesSection projectId="p1" />);
    expect(screen.getByText("Screen studio")).toBeInTheDocument();

    await openRowMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    fireEvent.change(await screen.findByLabelText("Canvas URL"), {
      target: { value: "https://design.example.com/c/other_2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith({
        resourceId: "res-1",
        data: { resource_ref: { url: "https://design.example.com/c/other_2", workflow_id: "w1" } },
      }),
    );
  });

  it("removes a canvas", async () => {
    resources = [CANVAS];
    renderWithI18n(<ProjectResourcesSection projectId="p1" />);
    await openRowMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith("res-1"));
  });
});
