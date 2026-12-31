import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import type { TrainApi, TrainPlan, TrainRequest } from "@multica/core/projects/train";
import { useWindowStore } from "@multica/core/window";
import { NavigationProvider } from "../../../navigation";
import { WindowHostProvider, type WindowHost } from "../../../window/window-host";
import { renderWithI18n } from "../../../test/i18n";
import { ago, planData, seedPlan, type PlanData } from "./plan.fixture";

const api = vi.hoisted(() => ({ getBaseUrl: () => "", rerunIssue: vi.fn(async () => ({}) as never) }));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/ui/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("../../../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("../../../issues/components/issue-peek", () => ({ IssuePeekHost: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@multica/core/chat", async (original) => ({
  ...(await original<object>()),
  useChatStore: (select: (s: unknown) => unknown) => select({ quickChatAgentId: null }),
}));
// The box to the main agent is the chat's own, tested there.
vi.mock("./pilot-words", () => ({ PilotWords: ({ children }: { children: React.ReactNode }) => children }));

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
const pick = (identifier: string) => {
  for (const row of rows()) {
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
    await waitFor(() => expect(screen.getByRole("button", { name: "Merge" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(count()).toBe(total - 1));
    expect(read().textContent).not.toContain("EX-31");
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
});
