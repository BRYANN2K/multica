import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { issueKeys } from "@multica/core/issues/queries";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { workspaceWaitingSummariesOptions } from "@multica/core/issues/wakeups";
import { NavigationProvider } from "../../../navigation";
import { renderWithI18n } from "../../../test/i18n";
import { planData, seedPlan, WS, type PlanData } from "./plan.fixture";

const api = vi.hoisted(() => ({
  // Approving reads the task again, to post nothing about a text that changed.
  getIssue: vi.fn(async (id: string) => ({ id, description: "## Why\n\nPeople lose their cart." })),
  updateIssue: vi.fn(async () => ({})),
  createComment: vi.fn(async () => ({})),
  rerunIssue: vi.fn(async () => ({})),
  getBaseUrl: () => "",
  listIssues: vi.fn(async (): Promise<{ issues: unknown[]; total: number }> => { throw new Error("down"); }),
  listWorkspaceWaitingSummaries: vi.fn(async () => { throw new Error("down"); }),
}));
const notify = vi.hoisted(() => vi.fn());
const guest = vi.hoisted(() => ({ current: false }));
const push = vi.hoisted(() => vi.fn());
vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }) }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/platform", async (original) => ({ ...(await original<object>()), showSystemNotification: notify }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => guest.current }));

import { PlanHostProvider, type PlanHost } from "./plan-host";
import { PlanOrInbox } from "./plan-page";
import { PlanSettingsPage } from "./plan-settings";
import { PlanView } from "./plan-view";
import { PlanWatcher } from "./plan-watcher";

function mount(ui: React.ReactElement, { data = planData(), host = {}, search = "", before }: { data?: PlanData; host?: PlanHost; search?: string; before?: (qc: QueryClient) => void } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  seedPlan(qc, data);
  before?.(qc);
  const nav = { push, replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(search), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  return renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PlanHostProvider value={host}>{ui}</PlanHostProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
}
const without = (...numbers: number[]) => {
  const data = planData();
  data.issues = data.issues.filter((c) => !numbers.includes(c.number));
  return data;
};
const region = (name: string) => screen.getByRole("region", { name });

beforeEach(() => {
  vi.clearAllMocks();
  guest.current = false;
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, notices: {}, restarted: {} });
});

describe("For you", () => {
  it("AC-P1-2, AC-P1-8: lists what to do, with the criteria and the checks", () => {
    const { container } = mount(<PlanView />);
    expect([...container.querySelectorAll("[data-plan-ask]")].map((e) => e.getAttribute("data-plan-ask"))).toEqual(["answer", "review", "review", "approve"]);
    const list = region("For you");
    expect(list.textContent).toContain("Read PR #183 EX-31 Settings, on the left10 of 10 criteria met, checks green");
    expect(list.textContent).toContain("7 of 8 criteria met");
  });

  it("AC-P1-2: opens the review of the card", () => {
    const openReview = vi.fn();
    mount(<PlanView />, { host: { openReview } });
    fireEvent.click(screen.getAllByRole("button", { name: "Open review" })[0]!);
    expect(openReview).toHaveBeenCalledWith("c31");
  });

  it("AC-P1-4: answers the question on the page", () => {
    mount(<PlanView />);
    fireEvent.click(within(region("For you")).getByRole("button", { name: "Answer" }));
    expect(screen.getByText("By provider")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("AC-P1-3: posts the approval only after the second click, to the agent of the step before", async () => {
    mount(<PlanView />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByTestId("plan-approve-text").textContent).toBe("@Kit I approve the step “Go”. You can start “Making”.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByTestId("plan-approve-text")).toBeNull());
    expect(api.createComment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Post it, Kit starts" }));
    await waitFor(() => expect(api.createComment).toHaveBeenCalledTimes(1));
    expect((api.createComment.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["c34", "[@Kit](mention://agent/kit) I approve the step “Go”. You can start “Making”."]);
    // The move starts the run, so the comment starts none.
    expect((api.createComment.mock.calls[0] as unknown[])[5]).toEqual(["kit"]);
    await waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith("c34", { status: "making" }));
  });

  it("AC-P1-11: says so in one line when nothing waits", () => {
    mount(<PlanView />, { data: without(31, 32, 33, 34) });
    expect(screen.getByTestId("plan-nothing").textContent).toBe("Nothing waits for you.");
  });
});

describe("Finding one's way", () => {
  it("shows the first rows of a group, as many as the setting says", () => {
    usePlanStore.getState().changeSettings({ firstRows: 2 });
    mount(<PlanView />);
    const list = region("For you");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(within(list).getByRole("button", { name: "Show 2 more" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
  });

  it("limits the cards nobody has in the same way, so that what waits for me stays in sight", () => {
    usePlanStore.getState().changeSettings({ firstRows: 1 });
    mount(<PlanView />);
    const list = region("Nobody on it");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByRole("button", { name: "Show 1 more" })).toBeTruthy();
  });

  it("goes from a number at the top to its cards", () => {
    Element.prototype.scrollIntoView = vi.fn();
    mount(<PlanView />);
    fireEvent.click(screen.getByRole("button", { name: /wait for you$/ }));
    expect(document.activeElement).toBe(region("For you"));
    fireEvent.click(screen.getByRole("button", { name: /with nobody$/ }));
    expect(document.activeElement).toBe(region("Nobody on it"));
  });
});

describe("Plan rows", () => {
  it("shows a card with a button at the top once only", () => {
    const { container } = mount(<PlanView projectId="shop" />, { data: without(23, 24) });
    expect(container.querySelectorAll('[data-peek-target="c31"]')).toHaveLength(1);
    expect(screen.getByText("Kit runs 3, Ada and Quinn are free")).toBeTruthy();
  });

  it("AC-P1-7: moves a card to the workflow's own first step, and says when it is refused", async () => {
    mount(<PlanView />);
    const [first, second] = screen.getAllByRole("button", { name: "Ask Ada for the spec" });
    fireEvent.click(first!);
    await waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith("c41", { status: "idea" }));
    expect(await screen.findByText("Ada takes it")).toBeTruthy();
    api.updateIssue.mockRejectedValueOnce(new Error("no"));
    fireEvent.click(second!);
    await waitFor(() => expect(api.updateIssue).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Ask Ada for the spec" })).toBeTruthy());
  });

  it("AC-P1-9: follows the cards without a reload", async () => {
    let cache!: QueryClient;
    mount(<PlanView />, { before: (qc) => { cache = qc; } });
    expect(screen.getByTestId("plan-counts").textContent).toContain("14 open");
    const { issues } = without(31, 23);
    api.listIssues.mockResolvedValueOnce({ issues, total: issues.length });
    await cache.invalidateQueries({ queryKey: issueKeys.tableAll(WS) });
    await waitFor(() => expect(screen.getByTestId("plan-counts").textContent).toContain("12 open: 3 wait for you, 1 with nobody"));
  });

  it("AC-P1-10, AC-N1-6: names what could not be read, and accuses nobody", async () => {
    mount(<PlanView />, { before: (qc) => qc.removeQueries({ queryKey: workspaceWaitingSummariesOptions(WS).queryKey }) });
    expect(await screen.findByText(/Could not be read: what tasks wait for/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Nobody on it" })).toBeNull();
    expect(region("For you")).toBeTruthy();
  });
});

describe("Nobody on it", () => {
  it("AC-N1-3: starts the agent of the step, again when it has the card", async () => {
    mount(<PlanView />);
    fireEvent.click(screen.getByRole("button", { name: "Start Kit" }));
    await waitFor(() => expect(api.rerunIssue).toHaveBeenCalledWith("c23"));
    const data = planData();
    data.issues.find((c) => c.number === 24)!.assignee_id = "kit" as never;
    document.body.innerHTML = "";
    mount(<PlanView />, { data });
    fireEvent.click(screen.getByRole("button", { name: "Start Quinn" }));
    await waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith("c24", { assignee_type: "agent", assignee_id: "quinn" }));
  });

  it("AC-N1-4: names the machine that is offline instead of a button", () => {
    const data = planData();
    data.runtimes[1]!.status = "offline";
    mount(<PlanView />, { data });
    expect(screen.queryByRole("button", { name: "Start Quinn" })).toBeNull();
    expect(region("Nobody on it").textContent).toContain("Quinn can’t start: server-1 is offline");
  });

  it("waits as long as the person chose", () => {
    usePlanStore.getState().changeSettings({ nobodyAfterMinutes: 20 });
    mount(<PlanView />);
    expect(region("Nobody on it").textContent).toContain("EX-24");
    expect(region("Nobody on it").textContent).not.toContain("EX-23");
  });

  it("AC-N1-7: shows a disk under the chosen room, with the machine's name", () => {
    const host = { disks: [{ daemonId: "d-mac", name: "studio", freePercent: 8.4 }] };
    mount(<PlanView />, { host });
    expect(screen.getByTestId("plan-machines").textContent).toMatch(/only 8% of the disk is free/);
    document.body.innerHTML = "";
    usePlanStore.getState().changeSettings({ lowDiskPercent: 5 });
    mount(<PlanView />, { host });
    expect(screen.queryByTestId("plan-machines")).toBeNull();
  });
});

describe("PlanWatcher", () => {
  const crashed = () => {
    const data = without(24);
    Object.assign(data.runs.find((r) => r.id === "r4")!, { status: "failed" });
    return data;
  };

  it("AC-N1-2: notifies once for each card", async () => {
    const { unmount } = mount(<PlanWatcher />);
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
    unmount();
    mount(<PlanWatcher />);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("AC-N1-8: starts nothing by itself unless it was turned on", async () => {
    mount(<PlanWatcher />, { data: crashed() });
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(api.rerunIssue).not.toHaveBeenCalled();
  });

  it("AC-N1-9: turned on, restarts a crashed run once and writes it on the card", async () => {
    usePlanStore.getState().changeSettings({ autoRestart: true });
    const { unmount } = mount(<PlanWatcher />, { data: crashed() });
    await waitFor(() => expect(api.createComment).toHaveBeenCalledTimes(1));
    expect(api.rerunIssue).toHaveBeenCalledWith("c23");
    unmount();
    mount(<PlanWatcher />, { data: crashed() });
    expect(api.rerunIssue).toHaveBeenCalledTimes(1);
  });
});

describe("PlanOrInbox", () => {
  it("opens the plan, and the Inbox for a link to it and for guests", () => {
    const page = <PlanOrInbox inbox={<p>the inbox</p>} />;
    const plan = mount(page);
    expect(screen.queryByText("the inbox")).toBeNull();
    expect(screen.getByText("Inbox").closest("a")?.getAttribute("href")).toBe("/acme/inbox?view=inbox");
    plan.unmount();
    for (const search of ["view=inbox", "issue=EX-1"]) {
      const { unmount } = mount(page, { search });
      expect(screen.getByText("the inbox")).toBeTruthy();
      unmount();
    }
    guest.current = true;
    mount(page);
    expect(screen.getByText("the inbox")).toBeTruthy();
  });
});

it("saves the settings when a field is left, and keeps them sensible", () => {
  mount(<PlanSettingsPage />);
  const type = (label: string, value: string) => {
    const field = screen.getByLabelText(label);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  type("Report a task with nobody on it", "45");
  type("Report a disk almost full", "400");
  type("Met", "OK, Bon");
  type("Not met", "");
  const { settings } = usePlanStore.getState();
  expect(settings).toMatchObject({ nobodyAfterMinutes: 45, lowDiskPercent: 100 });
  expect(settings.verdictTable).toMatchObject({ held: "OK, Bon", notHeld: DEFAULT_PLAN_SETTINGS.verdictTable.notHeld });
  type("Report a task with nobody on it", "");
  expect(usePlanStore.getState().settings.nobodyAfterMinutes).toBe(45);
});
