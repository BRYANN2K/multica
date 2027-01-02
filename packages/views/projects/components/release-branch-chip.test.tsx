// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithI18n } from "../../test/i18n";
import { DesignFileChip } from "./design-file-chip";
import { ReleaseBranchChip } from "./release-branch-chip";

const mutate = vi.fn();
vi.mock("@multica/core/projects", () => ({
  useUpdateProjectResource: () => ({ mutate, reset: vi.fn(), isPending: false, isError: false }),
}));

const resource = (release_branch?: string) => ({
  id: "res-1",
  project_id: "p1",
  workspace_id: "w1",
  resource_type: "github_repo" as const,
  resource_ref: { url: "https://github.com/acme/site", ref: "dev", sparse_paths: ["web"], release_branch },
  label: null,
  position: 0,
  created_at: "2027-01-01T00:00:00Z",
  created_by: "u1",
});

const open = (release_branch?: string) => {
  renderWithI18n(<ReleaseBranchChip resource={resource(release_branch)} readOnly={false} className="" />);
  fireEvent.click(screen.getByRole("button", { name: /^Publishes from/ }));
  return screen.getByRole("textbox", { name: "Publishes from" });
};

describe("ReleaseBranchChip", () => {
  beforeEach(() => mutate.mockClear());

  it("saves the branch and keeps every other field", () => {
    fireEvent.change(open(), { target: { value: " main " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0]![0]).toEqual({
      resourceId: "res-1",
      data: { resource_ref: { url: "https://github.com/acme/site", ref: "dev", sparse_paths: ["web"], release_branch: "main" } },
    });
  });

  it("clears it, and sends nothing when nothing changed", () => {
    const field = open("main");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Publishes from/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Publishes from" }), { target: { value: "" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Publishes from" }), { key: "Enter" });
    expect(mutate.mock.calls[0]![0].data.resource_ref.release_branch).toBeUndefined();
  });

  it("refuses a name git would refuse", () => {
    fireEvent.change(open(), { target: { value: "my branch" } });
    expect(screen.getByRole("alert").textContent).toBe("Not a valid branch name.");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("only shows it to those who cannot edit", () => {
    renderWithI18n(<ReleaseBranchChip resource={resource("main")} readOnly className="" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("main")).toBeTruthy();
  });
});

describe("DesignFileChip", () => {
  beforeEach(() => mutate.mockClear());

  it("names the default file, and keeps every other field when another one is chosen", () => {
    renderWithI18n(<DesignFileChip resource={resource("main")} readOnly={false} className="" />);
    fireEvent.click(screen.getByRole("button", { name: "Design rules: DESIGN.md" }));
    const field = screen.getByRole("textbox", { name: "Design rules" });
    fireEvent.change(field, { target: { value: "../other/rules.md" } });
    expect(screen.getByRole("alert").textContent).toBe("Use a path inside the repository.");
    fireEvent.change(field, { target: { value: "docs/rules.md" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0]![0].data.resource_ref).toEqual({
      url: "https://github.com/acme/site",
      ref: "dev",
      sparse_paths: ["web"],
      release_branch: "main",
      design_file: "docs/rules.md",
    });
  });
});
