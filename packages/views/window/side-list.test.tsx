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
vi.mock("../runtimes/components/runtime-quota-popover", () => ({ RuntimeQuotaStatus: () => null }));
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
  useSideListStore.setState({ folded: {} });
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

function mount(pathname = "/acme/inbox", sidebar?: Parameters<typeof seedSidebar>[1]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  const data = planData();
  if (sidebar) data.issues.find((issue) => issue.id === "c23")!.project_id = "ops";
  seedPlan(qc, data);
  if (sidebar) seedSidebar(qc, sidebar);
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname, searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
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
  it("lists open tasks under their project, without the project's name, with the criteria held", () => {
    mount();
    expect(screen.getByRole("button", { name: /^Shop/ })).toHaveAttribute("aria-expanded", "true");
    expect(row("c31")).toHaveTextContent("Settings, on the left");
    expect(row("c31")).not.toHaveTextContent("Shop:");
    expect(row("c31")).toHaveTextContent("10/10");
    expect(row("c32")).toHaveTextContent("7/8");
  });

  it("marks the task on screen", () => {
    mount("/acme/issues/EX-21");
    expect(row("c21")).toHaveAttribute("aria-current", "page");
    expect(row("c21")).toHaveAttribute("tabindex", "0");
    expect(row("c31")).not.toHaveAttribute("aria-current");
  });

  it("filters on what waits for the person", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /^Waiting for you/ }));
    expect(row("c31")).not.toBeNull();
    expect(row("c21")).toBeNull();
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
    expect(row("c31")).toBeNull();
    fireEvent.keyDown(row("shop")!, { key: "ArrowRight" });
    expect(useSideListStore.getState().folded).toEqual({});
  });

  const headers = () =>
    [...document.querySelectorAll<HTMLElement>("[data-side-row][aria-expanded]")].map((el) => el.dataset.sideRow);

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

  it("customises the sidebar from the menu at the foot", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Customize sidebar/ }));
    expect(await screen.findByText("Customize sidebar")).toBeInTheDocument();
  });

  it("hides what the person hid from the sidebar", () => {
    mount("/acme/inbox", { prefs: { showDocs: false } });
    expect(screen.queryByRole("link", { name: /Docs/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Automations/ })).toBeInTheDocument();
  });

  it("leads to the pages of the workspace, from the foot and its menu", async () => {
    mount();
    for (const name of [/Docs/, /Automations/, /Machines|Runtimes/, /Notifications/, /Settings/]) {
      expect(screen.getAllByRole("link", { name }).length).toBeGreaterThan(0);
    }
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    for (const name of [/Agents/, /Skills/, /Analytics/]) {
      expect(await screen.findByRole("menuitem", { name })).toBeInTheDocument();
    }
  });
});
