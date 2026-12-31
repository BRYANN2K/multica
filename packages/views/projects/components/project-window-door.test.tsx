import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { useModalStore } from "@multica/core/modals";
import { ProjectWindowDoor } from "./project-window-door";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
const look = vi.hoisted(() => ({ inWindow: true }));

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: "u1" } }) }));
vi.mock("@multica/core/projects", () => ({ recordProjectUse: vi.fn() }));
vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({
    factory: () => "/acme/factory",
    projectFactory: (id: string) => `/acme/projects/${id}/factory`,
  }),
}));
vi.mock("../../navigation", () => ({
  useNavigation: () => ({ searchParams: new URLSearchParams(nav.search), replace: nav.replace }),
}));
vi.mock("../../window/window-host", () => ({ useInWindow: () => look.inWindow }));

const open = () =>
  render(
    <ProjectWindowDoor projectId="p1">
      <p>the page</p>
    </ProjectWindowDoor>,
  );

describe("ProjectWindowDoor", () => {
  beforeEach(() => {
    nav.search = "";
    nav.replace.mockClear();
    look.inWindow = true;
    useModalStore.getState().close();
  });

  it("leads to the factory filtered on the project", () => {
    open();
    expect(nav.replace).toHaveBeenCalledWith("/acme/factory?project=p1");
    expect(screen.queryByText("the page")).toBeNull();
  });

  it("keeps the page outside the full window", () => {
    look.inWindow = false;
    open();
    expect(screen.getByText("the page")).toBeTruthy();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it.each(["chat=c1", "tab=chat"])("keeps the discussion reachable with %s", (search) => {
    nav.search = search;
    open();
    expect(screen.getByText("the page")).toBeTruthy();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("opens the settings for what the overview showed", () => {
    nav.search = "tab=overview";
    open();
    expect(useModalStore.getState().modal).toBe("project-settings");
  });

  it("keeps a saved view on the project's own board", () => {
    nav.search = "view=v1";
    open();
    expect(nav.replace).toHaveBeenCalledWith("/acme/projects/p1/factory?view=v1");
  });
});
