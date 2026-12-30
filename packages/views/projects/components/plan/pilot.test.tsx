import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import type { TrainApi, TrainPlan, TrainRequest } from "@multica/core/projects/train";
import { useWindowStore } from "@multica/core/window";
import { NavigationProvider } from "../../../navigation";
import { WindowHostProvider, type WindowHost } from "../../../window/window-host";
import { renderWithI18n } from "../../../test/i18n";
import { planData, seedPlan } from "./plan.fixture";

const api = vi.hoisted(() => ({ getBaseUrl: () => "" }));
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

function mount({ host = {}, search = "", web = false }: { host?: PlanHost; search?: string; web?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  seedPlan(qc, planData());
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

// Cards leave at once: jsdom plays no animation.
MotionGlobalConfig.skipAnimations = true;

const card = () => [...document.querySelectorAll<HTMLElement>("[data-pilot-ask]")].at(-1)!;
const deck = () => screen.getByRole("group", { name: /^Decision \d+ of \d+$/ });
const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));

beforeEach(() => {
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, notices: {}, restarted: {} });
  useDiscussionStore.setState((s) => ({ settings: { ...s.settings, holdToMerge: false } }));
  useWindowStore.setState({ enabled: true });
});

describe("Pilot", () => {
  it("says how many things wait, and shows one of them", () => {
    mount();
    const count = Number(/^(\d+) things wait for you$/.exec(screen.getByRole("heading", { level: 1 }).textContent!)?.[1]);
    expect(count).toBeGreaterThan(1);
    expect(deck()).toHaveAccessibleName(`Decision 1 of ${count}`);
    expect(document.querySelectorAll("[data-pilot-ask]")).toHaveLength(1);
  });

  it("looks at the next ones with the arrows, without deciding", async () => {
    mount();
    const first = card().textContent;
    fireEvent.keyDown(deck(), { key: "ArrowRight" });
    await waitFor(() => expect(deck()).toHaveAccessibleName(/^Decision 2 /));
    fireEvent.keyDown(deck(), { key: "ArrowLeft" });
    await waitFor(() => expect(deck()).toHaveAccessibleName(/^Decision 1 /));
    await waitFor(() => expect(card().textContent).toBe(first));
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
    // EX-31 holds every criterion; EX-32 does not, and says why instead.
    for (let i = 0; i < 10 && !card().textContent!.includes("EX-31"); i++) next();
    await waitFor(() => expect(card().textContent).toContain("EX-31"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Merge" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(card().textContent).not.toContain("EX-31"));
  });

  it("keeps the whole plan one step away, and the former page when the window is off", () => {
    mount({ search: "plan=all" });
    expect(screen.getByRole("region", { name: "For you" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pilot" })).toBeInTheDocument();
  });

  it("is not there in a web browser", () => {
    mount({ web: true });
    expect(screen.getByRole("region", { name: "For you" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pilot" })).toBeNull();
  });

  it("is not there when the window is off", () => {
    useWindowStore.setState({ enabled: false });
    mount();
    expect(screen.getByRole("region", { name: "For you" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pilot" })).toBeNull();
  });
});
