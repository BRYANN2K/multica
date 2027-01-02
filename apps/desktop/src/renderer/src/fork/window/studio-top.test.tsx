import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { StudioTopBar } from "./studio-top";

const shell = vi.hoisted(() => ({ guest: false, space: null as string | null, roomy: true, navigate: vi.fn() }));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<object>()),
  useQuery: () => ({ data: undefined }),
}));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<object>()),
  useCurrentWorkspace: () => ({ id: "ws", slug: "acme" }),
}));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => shell.guest }));
vi.mock("@multica/views/window", () => ({ PlanRings: () => <span data-testid="plan-rings" /> }));
vi.mock("@multica/views/window/studio", () => ({
  StudioAgentsMenu: () => <span data-testid="agents-menu" />,
  StudioDock: ({ issues }: { issues?: { label: string; onSelect: () => void } | null }) => (
    <nav>{issues && <button onClick={issues.onSelect}>{issues.label}</button>}</nav>
  ),
  StudioProjectMenu: () => null,
}));
vi.mock("@multica/views/common/shortcut-keycaps", () => ({ ActionShortcutKeycaps: () => null }));
vi.mock("@/components/window-toolbar", () => ({ WindowHistoryButtons: () => null }));
vi.mock("@/hooks/use-window-chrome", () => ({ useWindowChrome: () => ({ toolbarLeadingInset: 80, hasTitleBarOverlay: false }) }));
vi.mock("@/stores/tab-store", () => ({
  useActiveTabUrl: () => "/acme/inbox",
  useActiveGroup: () => ({ tabs: [] }),
  useTabStore: { getState: () => ({ navigateActiveSession: shell.navigate }) },
}));
vi.mock("../workbench", () => ({ WorkbenchControls: () => <span data-testid="tools" /> }));
vi.mock("./mode-counts", () => ({ useModeCounts: () => ({}) }));
vi.mock("../tracker/free-count", () => ({ useFreeCount: () => undefined }));
vi.mock("./studio", () => ({
  useHomeProject: () => {},
  useSpaceUrl: () => shell.space,
  useStudio: () => ({ shown: null, projectId: null, lit: null }),
}));

const setStudioTitleBar = vi.fn();

beforeEach(() => {
  Object.assign(shell, { guest: false, space: null, roomy: true });
  shell.navigate.mockClear();
  setStudioTitleBar.mockClear();
  Object.assign(window, {
    desktopAPI: { setStudioTitleBar },
    matchMedia: () => ({ matches: shell.roomy, addEventListener: () => {}, removeEventListener: () => {} }),
  });
});

const mount = () =>
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <StudioTopBar />
    </I18nProvider>,
  );
const gear = () => screen.getByRole("button", { name: "Space and settings" });

describe("studio top bar", () => {
  it("shows the plans before the agents, and moves the window's own buttons while it is up", () => {
    const view = mount();
    const plans = screen.getByTestId("plan-rings");
    expect(plans.compareDocumentPosition(screen.getByTestId("agents-menu"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // In the draggable bar, what is clicked has to say it is not a handle.
    expect(plans.parentElement!.style.getPropertyValue("-webkit-app-region") || (plans.parentElement!.style as unknown as Record<string, string>).WebkitAppRegion).toBe("no-drag");
    expect(setStudioTitleBar).toHaveBeenLastCalledWith(true);
    view.unmount();
    expect(setStudioTitleBar).toHaveBeenLastCalledWith(false);
  });

  it("opens the space from the gear, lit while one is in it", () => {
    const view = mount();
    fireEvent.click(gear());
    expect(shell.navigate).toHaveBeenLastCalledWith("/acme/agents");
    expect(gear()).not.toHaveAttribute("aria-current");
    view.unmount();
    shell.space = "/acme/agents";
    shell.guest = true;
    mount();
    expect(gear()).toHaveAttribute("aria-current", "page");
    // A guest has no agents: neither their menu nor their page.
    expect(screen.queryByTestId("agents-menu")).toBeNull();
    fireEvent.click(gear());
    expect(shell.navigate).toHaveBeenLastCalledWith("/acme/settings?tab=you");
  });

  it("keeps the issues in the dock before a tracker is connected, except for a guest", () => {
    const view = mount();
    fireEvent.click(screen.getByRole("button", { name: "Issues" }));
    expect(shell.navigate).toHaveBeenLastCalledWith("/acme/tracker");
    view.unmount();
    shell.guest = true;
    mount();
    expect(screen.queryByRole("button", { name: "Issues" })).toBeNull();
  });

  it("leaves the tools to the rail", () => {
    mount();
    expect(screen.queryByTestId("tools")).toBeNull();
    expect(screen.queryByRole("button", { name: "Tools" })).toBeNull();
  });
});
