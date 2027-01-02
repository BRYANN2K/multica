import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { usePilotPlaceStore } from "@multica/core/projects/plan-place-store";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import type { TrainApi, TrainPlan, TrainRequest } from "@multica/core/projects/train";
import { useWindowStore } from "@multica/core/window";
import { NavigationProvider } from "../../../navigation";
import { WindowHostProvider, type WindowHost } from "../../../window/window-host";
import { renderWithI18n } from "../../../test/i18n";
import { ago, planData, seedPlan, type PlanData } from "./plan.fixture";

const api = vi.hoisted(() => ({
  getBaseUrl: () => "",
  rerunIssue: vi.fn(async () => ({}) as never),
  markInboxRead: vi.fn(async () => ({}) as never),
  sendChatMessage: vi.fn(async () => ({}) as never),
}));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/ui/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("../../../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("../../../issues/components/issue-peek", () => ({ IssuePeekHost: ({ children }: { children: React.ReactNode }) => (
    <>
      <i data-testid="side-preview" />
      {children}
    </>
  ),
}));
vi.mock("@multica/core/chat", async (original) => ({
  ...(await original<object>()),
  useChatStore: (select: (s: unknown) => unknown) => select({ quickChatAgentId: null }),
}));
import { PlanHostProvider, type PlanHost } from "./plan-host";
import { PlanOrInbox } from "./plan-page";

/** What the desktop window lends; a web browser has none. */
const desktop: WindowHost = {
  place: { kind: "overview", id: null, projectId: null },
  open: vi.fn(),
  terminals: [],
  stopTerminal: vi.fn(),
};

function mount({ host = {}, search = "", web = false, data = planData() }: { host?: PlanHost; search?: string; web?: boolean; data?: PlanData } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  seedPlan(qc, data);
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(search), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PlanHostProvider value={host}>
            {web ? (
              <PlanOrInbox inbox={<p>the inbox</p>} />
            ) : (
              <WindowHostProvider host={desktop}>
                <PlanOrInbox inbox={<p>the inbox</p>} />
              </WindowHostProvider>
            )}
          </PlanHostProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return nav;
}

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-pilot-row]")];
const read = () => document.querySelector<HTMLElement>("[data-pilot-decision]")!;
const current = () => document.querySelector<HTMLElement>('[data-pilot-row][aria-current="true"]')!;
const count = () => Number(/^(\d+) decisions?$/.exec(screen.getByText(/^\d+ decisions?$/).textContent!)?.[1]);
const folds = () => rows().filter((row) => row.hasAttribute("aria-expanded"));
const fold = (name: string) => folds().find((row) => row.textContent!.startsWith(name))!;
const entries = () => rows().filter((row) => !row.hasAttribute("aria-expanded"));
const pick = (identifier: string) => {
  for (const row of folds()) if (row.getAttribute("aria-expanded") === "false" && !row.textContent!.startsWith("New since")) fireEvent.click(row);
  for (const row of entries()) {
    fireEvent.click(row);
    if (read()?.textContent?.includes(identifier)) return;
  }
  throw new Error(`no decision about ${identifier}`);
};

// jsdom lays nothing out: the list needs a height to know which rows are in view.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 360 });
});

beforeEach(() => {
  api.rerunIssue.mockClear();
  api.markInboxRead.mockClear();
  usePilotPlaceStore.setState({ places: {} });
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, notices: {}, restarted: {} });
  useDiscussionStore.setState((s) => ({ settings: { ...s.settings, holdToMerge: false } }));
  useWindowStore.setState({ enabled: true });
});

describe("Pilot", () => {
  it("lists what waits under one count, and reads the first", () => {
    mount();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("What waits for you");
    expect(count()).toBeGreaterThan(1);
    expect(current()).toBe(rows()[0]);
    expect(document.querySelectorAll("[data-pilot-decision]")).toHaveLength(1);
    // The agent that asked is stopped: its question heads the page.
    expect(within(read()).getByRole("heading", { level: 2 })).toHaveTextContent("Which names go first in the menu?");
  });

  it("shows no number when the plan could not be read", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithI18n(
      <QueryClientProvider client={qc}>
        <WorkspaceSlugProvider slug="acme">
          <NavigationProvider value={{ push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (path: string) => path } as never}>
            <WindowHostProvider host={desktop}>
              <PlanOrInbox inbox={<p>the inbox</p>} />
            </WindowHostProvider>
          </NavigationProvider>
        </WorkspaceSlugProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText(/decisions?$/)).not.toBeInTheDocument();
  });

  it("goes to the next one with J and back with K, without deciding", async () => {
    mount();
    const total = count();
    const first = read().textContent;
    fireEvent.keyDown(document.body, { key: "j" });
    await waitFor(() => expect(current()).toBe(rows()[1]));
    fireEvent.keyDown(document.body, { key: "k" });
    await waitFor(() => expect(read().textContent).toBe(first));
    expect(count()).toBe(total);
  });

  it("merges a reviewed pull request as a train of one, then moves on", async () => {
    const start = vi.fn(async () => ({}) as never);
    const train: TrainApi = {
      plan: vi.fn(async (request: TrainRequest): Promise<TrainPlan> => ({
        repo: request.repo, projectId: request.projectId, target: "main", targetSha: "abc", squash: false, checks: ["ci"], refusal: null,
        cars: request.cars.map((car) => ({ ...car, title: "", url: "", branch: "b", head: "abc", reason: null, joined: [] })),
      })),
      start,
      stop: vi.fn(),
      list: vi.fn(async () => []),
      onChange: () => () => {},
    } as never;
    mount({ host: { train } });
    const total = count();
    // EX-31 holds every criterion.
    pick("EX-31");
    await waitFor(() => expect(screen.getByRole("button", { name: "Merge into main" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(count()).toBe(total - 1));
    expect(read().textContent).not.toContain("EX-31");
  });

  it("leaves the plan to its own counts, not a second number beside them", () => {
    mount({ search: "?plan=all" });
    expect(screen.getByTestId("plan-counts")).toBeInTheDocument();
    expect(screen.queryByText(/^\d+ decisions?$/)).not.toBeInTheDocument();
  });

  it("counts a failed run as a decision, and runs it again", async () => {
    const data = planData();
    data.runs.push({
      id: "r9", issue_id: "c34", agent_id: "kit", runtime_id: "mac", status: "failed",
      created_at: ago(9), started_at: ago(8), completed_at: ago(7),
    } as never);
    mount({ data });
    pick("EX-34");
    expect(read()).toHaveAttribute("data-pilot-decision", "failed");
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(api.rerunIssue).toHaveBeenCalledWith("c34", "r9"));
  });

  it("draws only the rows in view of hundreds of decisions", () => {
    const data = planData();
    const model = data.issues.find((issue) => issue.id === "c34")!;
    for (let n = 100; n < 300; n++) data.issues.push({ ...model, id: `c${n}`, number: n, identifier: `EX-${n}`, title: `Shop: Task ${n}` });
    mount({ data });
    expect(count()).toBeGreaterThan(200);
    expect(rows().length).toBeLessThan(40);
  });

  it("approves only a text there is to read, and names the step", () => {
    mount();
    pick("EX-34");
    expect(read()).toHaveAttribute("data-pilot-decision", "approve");
    expect(within(read()).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    fireEvent.click(within(read()).getByRole("button", { name: "Approve" }));
    expect(screen.getByTestId("plan-approve-text")).toHaveTextContent("I approve the step “Go”.");
    // The click moves the task, so the button says who that starts.
    expect(screen.getByRole("button", { name: "Post it, Kit starts" })).toBeInTheDocument();
  });

  it("offers the task, not an approval, when a person step has no text", () => {
    const data = planData();
    data.texts = {};
    mount({ data });
    pick("EX-34");
    expect(within(read()).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(read()).getByRole("button", { name: "Open the task" })).toBeInTheDocument();
    expect(within(read()).getByRole("button", { name: "Move to Making, Kit starts" })).toBeInTheDocument();
  });

  it("lists a failed run the agent has since left behind, until someone works on the task", () => {
    const data = planData();
    const failed = { id: "r9", issue_id: "c34", agent_id: "kit", runtime_id: "mac", status: "failed", created_at: ago(900), started_at: ago(899), completed_at: ago(890) };
    // The snapshot no longer has it: the agent finished something else.
    data.failures = [failed];
    mount({ data });
    expect(current()).toHaveTextContent("Read and write a ticket");
    pick("EX-34");
    expect(read()).toHaveAttribute("data-pilot-decision", "failed");
  });

  it("folds what waits by step, with its count, and remembers it", () => {
    mount();
    const step = folds().find((row) => row.textContent!.startsWith("Read"))!;
    const open = step.getAttribute("aria-expanded") === "true";
    const shown = entries().length;
    fireEvent.click(step);
    expect(fold("Read")).toHaveAttribute("aria-expanded", String(!open));
    expect(entries().length).not.toBe(shown);
    expect(usePilotPlaceStore.getState().places.ws?.open?.["step:read"]).toBe(!open);
  });

  it("opens and folds a group with Enter, and J goes through it", async () => {
    mount();
    const step = fold("Read");
    const open = step.getAttribute("aria-expanded") === "true";
    fireEvent.keyDown(step, { key: "Enter" });
    await waitFor(() => expect(fold("Read")).toHaveAttribute("aria-expanded", String(!open)));
    fireEvent.keyDown(fold("Read"), { key: "j" });
    await waitFor(() => expect(current()).not.toBe(fold("Read")));
  });

  it("keeps what is new at the bottom, folded, one row for each task", async () => {
    const data = planData();
    const news = (id: string, minutes: number) => ({
      id, type: "new_comment", issue_id: "c41", actor_type: "member", actor_id: "me", archived: false, read: false,
      title: "New look, what is left", issue_title: "New look, what is left", details: {}, created_at: ago(minutes),
    });
    data.inbox.push(news("n7", 5), news("n8", 9));
    mount({ data });
    const total = count();
    expect(fold("New since")).toHaveTextContent("1");
    expect(fold("New since")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(fold("New since"));
    fireEvent.click(entries().find((row) => row.textContent!.includes("New look"))!);
    fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));
    await waitFor(() => expect(api.markInboxRead).toHaveBeenCalledWith("n7"));
    expect(count()).toBe(total);
  });

  it("comes back to the row that was read", () => {
    mount();
    fireEvent.keyDown(document.body, { key: "j" });
    const read_ = read().textContent;
    cleanup();
    mount();
    expect(read().textContent).toBe(read_);
  });

  it("lists a question asked in a chat and answers it there", async () => {
    const data = planData();
    data.chats = [{ id: "s1", workspace_id: "ws", agent_id: "ada", title: "Release name", status: "active", waits_for_you: true, updated_at: ago(3), created_at: ago(30), has_unread: true }];
    mount({ data });
    fireEvent.click(entries().find((row) => row.textContent!.includes("Release name"))!);
    expect(read()).toHaveAttribute("data-pilot-decision", "chat");
    expect(screen.getByRole("button", { name: "Open the chat" })).toBeInTheDocument();
  });

  it("says nothing waits, and what goes on without the person", () => {
    const data = planData();
    data.issues = data.issues.filter((issue) => ["c13", "c21", "c22"].includes(issue.id));
    data.inbox = [];
    data.pulls = {};
    mount({ data });
    expect(screen.getByTestId("pilot-settled")).toHaveTextContent("Nothing waits for you");
    expect(screen.getByTestId("pilot-settled")).toHaveTextContent("3 tasks are running without you.");
  });

  it("keeps the whole plan one tab away", () => {
    const nav = mount({ search: "plan=all" });
    expect(screen.getByRole("region", { name: "For you" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "The plan" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "To decide" }));
    expect(nav.replace).toHaveBeenCalledWith("/acme/inbox");
  });

  it("leads to a task's studio in the Studio frame, and to a side preview elsewhere", () => {
    mount();
    expect(screen.queryByTestId("side-preview")).not.toBeNull();
    cleanup();
    useWindowStore.setState({ frame: "studio" });
    mount();
    expect(screen.queryByTestId("side-preview")).toBeNull();
    useWindowStore.setState({ frame: "standard" });
  });

  it("is not there in a web browser", () => {
    mount({ web: true });
    expect(screen.getByRole("region", { name: "For you" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "To decide" })).toBeNull();
  });

  it("is not there when the window is off", () => {
    useWindowStore.setState({ enabled: false });
    mount();
    expect(screen.getByRole("region", { name: "For you" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "To decide" })).toBeNull();
  });

  it("filters by kind inline and opens local changes beside the inbox", async () => {
    (desktop.open as ReturnType<typeof vi.fn>).mockClear();
    mount();
    // Fixture contains both PR review items and decision items, so the kind filter appears.
    const prsBtn = screen.getByRole("button", { name: /^PRs · \d+$/ });
    fireEvent.click(prsBtn);
    await waitFor(() => expect(read()).toHaveAttribute("data-pilot-decision", "review"));

    fireEvent.click(screen.getByRole("button", { name: "Local changes" }));
    expect(desktop.open).toHaveBeenCalledWith({ kind: "changes" }, { beside: true });
  });

  it("ignores J and K when focus is inside the right split pane", async () => {
    mount();
    const first = current();
    const beside = document.createElement("div");
    beside.setAttribute("data-beside-pane", "true");
    const inner = document.createElement("div");
    inner.tabIndex = 0;
    beside.appendChild(inner);
    document.body.appendChild(beside);
    try {
      inner.focus();
      fireEvent.keyDown(inner, { key: "j" });
      expect(current()).toBe(first);
    } finally {
      beside.remove();
    }
  });
});
