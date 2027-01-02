import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AutomationsRoute } from "./automations-route";

const at = vi.hoisted(() => ({ studio: true, guest: false, search: "", push: vi.fn() }));
vi.mock("./routes", () => ({ useStudioFrame: () => at.studio }));
vi.mock("@/stores/tab-store", () => ({ useActiveGroup: () => ({ projectId: "p1" }) }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/permissions", () => ({ useIsGuest: () => at.guest }));
vi.mock("@multica/core/paths", () => ({ useWorkspacePaths: () => ({ autopilots: () => "/acme/autopilots" }) }));
vi.mock("@multica/views/navigation", () => ({
  useNavigation: () => ({ push: at.push, searchParams: new URLSearchParams(at.search) }),
}));
vi.mock("@multica/views/autopilots/components", () => ({ AutopilotsPage: () => <p>former page</p> }));
vi.mock("@multica/views/window/automations", () => ({
  AutomationsPage: (props: { projectId: string; selectedId: string | null; onSelect: (id: string | null) => void }) => (
    <>
      <p>{`${props.projectId}:${props.selectedId}`}</p>
      <button onClick={() => props.onSelect("a 2")}>choose</button>
      <button onClick={() => props.onSelect(null)}>gone</button>
    </>
  ),
}));

beforeEach(() => {
  Object.assign(at, { studio: true, guest: false, search: "automation=a1" });
  at.push.mockClear();
});

it("shows the automations of the project in view, the one shown kept in the address", () => {
  render(<AutomationsRoute />);
  expect(screen.getByText("p1:a1")).toBeInTheDocument();
  fireEvent.click(screen.getByText("choose"));
  expect(at.push).toHaveBeenLastCalledWith("/acme/autopilots?automation=a+2");
  fireEvent.click(screen.getByText("gone"));
  expect(at.push).toHaveBeenLastCalledWith("/acme/autopilots");
});

it.each([{ studio: false }, { guest: true }])("keeps the page as it was for %o", (who) => {
  Object.assign(at, who);
  render(<AutomationsRoute />);
  expect(screen.getByText("former page")).toBeInTheDocument();
});
