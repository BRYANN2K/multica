import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { autopilotListOptions } from "@multica/core/autopilots/queries";
import { docTreeOptions } from "@multica/core/docs";
import { issueViewPreferenceOptions } from "@multica/core/issue-views/preferences";
import { V1_SIDEBAR_PREFS_SCOPE } from "@multica/core/navigation";
import { skillListOptions } from "@multica/core/workspace/queries";
import { useWindowStore } from "@multica/core/window";
import { planData, seedPlan, WS } from "../../projects/components/plan/plan.fixture";
import { StudioHomeLists } from "./home-lists";
import { StudioSpaceList } from "./space-list";
import { mountInWorkspace } from "../../test/studio-mount";

const api = vi.hoisted(() => ({ getBaseUrl: () => "" }));
const role = vi.hoisted(() => ({ guest: false }));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({
  ...(await original<object>()),
  useIsGuest: () => role.guest,
  useCurrentMember: () => ({ role: role.guest ? "guest" : "owner" }),
}));
vi.mock("../../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("../../layout/account-menu", () => ({ AccountMenu: () => <button type="button">Account</button> }));
// The desktop app, where the settings are ten sections and the window is the host.
vi.mock("../../platform/local-directory", async (original) => ({ ...(await original<object>()), isDesktopShell: () => true }));
vi.mock("../window-host", async (original) => ({ ...(await original<object>()), useInStudio: () => true }));

beforeEach(() => {
  role.guest = false;
  useWindowStore.setState({ enabled: true, frame: "studio" });
});

function seed(qc: Parameters<typeof seedPlan>[0]) {
  seedPlan(qc, planData());
  qc.setQueryData(skillListOptions(WS).queryKey, [{ id: "s1" }, { id: "s2" }] as never);
  qc.setQueryData(docTreeOptions(WS).queryKey, { docs: [{ id: "d1" }], folders: [] } as never);
  qc.setQueryData(autopilotListOptions(WS).queryKey, [] as never);
  const doc = { updated_at: "2026-01-01", prefs: {} } as never;
  qc.setQueryData(issueViewPreferenceOptions(WS, V1_SIDEBAR_PREFS_SCOPE).queryKey, doc);
  qc.setQueryData(issueViewPreferenceOptions(WS, { scope_type: "v1_projects" }).queryKey, doc);
}

const names = (list: HTMLElement) => within(list).getAllByRole("link").map((link) => link.textContent);

describe("the space's list", () => {
  it("lists the space then the settings' sections, and lights where one is", async () => {
    mountInWorkspace(<StudioSpaceList wsId={WS} url="/acme/settings?tab=taxonomy" />, seed);
    const [space, settings] = screen.getAllByRole("list");
    expect(names(space!)).toEqual(["Agents3", "Machines2", "Skills2", "Documents1", "Automations", "Usage and costs"]);
    expect(names(settings!)).toEqual(
      ["Studios and steps", "Connections", "Members and workspace", "Appearance", "You", "Notifications", "Shortcuts", "Tools of this Mac", "Advanced"],
    );
    // An address of before names a page: its section is lit.
    await waitFor(() => expect(screen.getByRole("link", { name: "Studios and steps" })).toHaveAttribute("aria-current", "page"));
    expect(screen.getByRole("link", { name: "Studios and steps" })).toHaveAttribute("href", "/acme/settings?tab=tasks");
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
  });

  it("keeps from a guest what a guest does not have", () => {
    role.guest = true;
    mountInWorkspace(<StudioSpaceList wsId={WS} url="/acme/docs" />, seed);
    expect(names(screen.getAllByRole("list")[0]!)).toEqual(["Documents1", "Automations"]);
  });
});

describe("the home's three lists", () => {
  it("says what waits, who is at work and the projects, each leading to its page", async () => {
    mountInWorkspace(<StudioHomeLists wsId={WS} />, seed);
    const waits = await screen.findByRole("region", { name: "For you" });
    await waitFor(() => expect(within(waits).getAllByRole("link").length).toBe(4));
    expect(within(waits).getByRole("link", { name: /Settings, on the left/ })).toHaveAttribute("href", "/acme/issues/EX-31");
    const work = screen.getByRole("region", { name: "At work" });
    expect(within(work).getByRole("link", { name: /lot 2/ })).toHaveTextContent("Kit, Making");
    const projects = screen.getByRole("region", { name: "Projects" });
    expect(within(projects).getByRole("link", { name: /Shop/ })).toHaveAttribute("href", "/acme/factory?project=shop");
  });

  it("says so when there is nothing", async () => {
    mountInWorkspace(<StudioHomeLists wsId={WS} />, (qc) => {
      seedPlan(qc, { ...planData(), issues: [], runs: [], inbox: [], pulls: {} });
    });
    expect(await screen.findByText("Nothing waits for you")).toBeInTheDocument();
    expect(screen.getByText("Nobody is at work")).toBeInTheDocument();
  });
});
