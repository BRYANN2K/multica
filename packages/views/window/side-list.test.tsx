import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { issueViewPreferenceOptions } from "@multica/core/issue-views/preferences";
import { V1_SIDEBAR_PREFS_SCOPE } from "@multica/core/navigation";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { useSideListStore } from "@multica/core/window";
import { NavigationProvider } from "../navigation";
import { planData, seedPlan, WS } from "../projects/components/plan/plan.fixture";
import { renderWithI18n } from "../test/i18n";

const api = vi.hoisted(() => ({
  getBaseUrl: () => "",
  putIssueViewPreference: vi.fn(async (..._args: unknown[]) => undefined),
}));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/core/chat", async (original) => ({
  ...(await original<object>()),
  useChatStore: (select: (s: unknown) => unknown) => select({ quickChatAgentId: null }),
}));
vi.mock("../layout/account-menu", () => ({ AccountMenu: () => null }));
vi.mock("../billing/trial-status", () => ({ TrialStatus: () => null }));
vi.mock("../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("../issues/actions", () => ({
  IssueContextMenuProvider: ({ children }: { children: React.ReactNode }) => children,
  IssueActionsContextMenu: ({ children }: { children: React.ReactNode }) => children,
}));

import { WindowSideList } from "./side-list";

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
// jsdom lays nothing out: give the virtual list a height to fill.
beforeAll(() => Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 2000 }));
afterAll(() => Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight));

beforeEach(() => {
  vi.clearAllMocks();
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS });
  useSideListStore.setState({ folded: {}, tasksPerProject: 3 });
});

/** A second project, and what the person saved of their sidebar. */
function seedSidebar(qc: QueryClient, saved: { order?: string[]; prefs?: object }) {
  qc.setQueryData(projectListOptions(WS).queryKey, {
    projects: [
      { id: "shop", title: "Shop", icon: null, workflow_id: "wf", created_at: "2026-01-01" },
      { id: "ops", title: "Ops", icon: null, workflow_id: "wf", created_at: "2026-01-02" },
    ],
    total: 2,
  } as never);
  const doc = (prefs: object) => ({ updated_at: "2026-01-01", prefs }) as never;
  qc.setQueryData(issueViewPreferenceOptions(WS, V1_SIDEBAR_PREFS_SCOPE).queryKey, doc(saved.prefs ?? {}));
  qc.setQueryData(issueViewPreferenceOptions(WS, { scope_type: "v1_projects" }).queryKey, doc({ projectOrder: saved.order ?? [] }));
}

function mount(pathname = "/acme/inbox", sidebar?: Parameters<typeof seedSidebar>[1], search = "") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  const data = planData();
  if (sidebar) data.issues.find((issue) => issue.id === "c23")!.project_id = "ops";
  seedPlan(qc, data);
  if (sidebar) seedSidebar(qc, sidebar);
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname, searchParams: new URLSearchParams(search), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <WindowSideList />
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return { nav, qc, wsId: WS };
}
const row = (key: string) => document.querySelector<HTMLElement>(`[data-side-row="${key}"]`);

describe("WindowSideList", () => {
  it("shows under a project only what waits or runs, without the project's name", () => {
    mount();
    expect(screen.getByRole("link", { name: /^Shop/ })).toHaveAttribute("href", "/acme/factory?project=shop");
    const tasks = [...document.querySelectorAll<HTMLElement>("a[data-side-row]:not([aria-expanded])")];
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.length).toBeLessThanOrEqual(3);
    for (const task of tasks) expect(task).not.toHaveTextContent("Shop:");
  });

  it("marks the project the factory is filtered on", () => {
    mount("/acme/factory", undefined, "project=shop");
    expect(row("shop")).toHaveAttribute("aria-current", "page");
  });

  it("marks the task on screen", () => {
    useSideListStore.setState({ tasksPerProject: 5 });
    mount("/acme/issues/EX-31");
    expect(row("c31")).toHaveAttribute("aria-current", "page");
    expect(row("c31")).toHaveAttribute("tabindex", "0");
  });

  it("keeps the projects when the person asks for no task under them", () => {
    useSideListStore.setState({ tasksPerProject: 0 });
    mount();
    expect(row("shop")).not.toBeNull();
    expect(row("shop")).not.toHaveAttribute("aria-expanded");
    expect(document.querySelector("a[data-side-row]:not([href*='factory'])")).toBeNull();
  });

  it("moves with the arrows and remembers a folded project", () => {
    mount();
    const header = row("shop")!;
    act(() => header.focus());
    fireEvent.keyDown(header, { key: "ArrowDown" });
    const first = document.activeElement as HTMLElement;
    expect(first.dataset.sideRow).not.toBe("shop");
    fireEvent.keyDown(first, { key: "ArrowUp" });
    expect(document.activeElement).toBe(row("shop"));
    fireEvent.keyDown(row("shop")!, { key: "ArrowLeft" });
    expect(useSideListStore.getState().folded).toEqual({ shop: true });
    expect(document.querySelectorAll("a[data-side-row]:not([href*='factory'])")).toHaveLength(0);
    fireEvent.keyDown(row("shop")!, { key: "ArrowRight" });
    expect(useSideListStore.getState().folded).toEqual({});
  });

  const headers = () =>
    [...document.querySelectorAll<HTMLElement>("a[data-side-row][href*='factory']")].map((el) => el.dataset.sideRow);

  it("orders projects as the sidebar does and saves a move there", async () => {
    mount("/acme/inbox", { order: ["ops", "shop"] });
    expect(headers()).toEqual(["ops", "shop"]);
    act(() => row("shop")!.focus());
    fireEvent.keyDown(row("shop")!, { key: "ArrowUp", altKey: true });
    await waitFor(() => expect(headers()).toEqual(["shop", "ops"]));
    expect(document.activeElement).toBe(row("shop"));
    expect(api.putIssueViewPreference.mock.calls[0]![0]).toMatchObject({
      scope_type: "v1_projects",
      prefs: { projectOrder: ["shop", "ops"] },
    });
  });

  it("leaves a project the sidebar does not hold where it is", () => {
    mount("/acme/inbox", { order: ["shop"] });
    expect(headers()).toEqual(["shop", "ops"]);
    expect(row("ops")).not.toHaveAttribute("aria-keyshortcuts");
    fireEvent.keyDown(row("ops")!, { key: "ArrowUp", altKey: true });
    expect(api.putIssueViewPreference).not.toHaveBeenCalled();
  });

  it("opens the project's menu from its button and from a right click", async () => {
    mount("/acme/inbox", { order: ["ops", "shop"] });
    fireEvent.click(screen.getByRole("button", { name: "Actions for Shop" }));
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Move up" })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.contextMenu(row("ops")!);
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
  });

  it("hides what the person hid from the sidebar", () => {
    mount("/acme/inbox", { prefs: { showDocs: false } });
    expect(screen.queryByRole("link", { name: /Docs/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Automations/ })).toBeInTheDocument();
  });

  it("keeps at the foot the pages about the workspace, and nothing else", () => {
    mount();
    for (const name of [/Docs/, /Automations/, /^Settings$/]) expect(screen.getByRole("link", { name })).toBeInTheDocument();
    for (const name of [/Machines|Runtimes/, /Notifications/]) expect(screen.queryByRole("link", { name })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });
});
