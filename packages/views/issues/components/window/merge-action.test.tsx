import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import type { TrainApi, TrainPlan, TrainRequest } from "@multica/core/projects/train";
import type { Issue } from "@multica/core/types";
import { NavigationProvider } from "../../../navigation";
import { PlanHostProvider } from "../../../projects/components/plan/plan-host";
import { planData, seedPlan } from "../../../projects/components/plan/plan.fixture";
import { renderWithI18n } from "../../../test/i18n";
import { WindowBoardProvider } from "./board-context";
import { WindowCardAction } from "./card";

const api = vi.hoisted(() => ({ getBaseUrl: () => "" }));
vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));

const planOf = ({ repo, projectId, cars }: TrainRequest): TrainPlan => ({
  repo,
  projectId,
  target: "next",
  targetSha: "e".repeat(40),
  squash: false,
  checks: ["build", "test"],
  refusal: null,
  cars: cars.map(({ number, issueId }) => ({
    number, issueId, title: "Change", url: "", branch: "b", head: "a".repeat(40), reason: null, joined: [],
  })),
});

/** The card of `issueId`: 31 has every criterion held, 32 has one that is not. */
function mount(issueId: "c31" | "c32", train: Partial<TrainApi> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  const data = planData();
  seedPlan(qc, data);
  const host: TrainApi = {
    plan: vi.fn(async (request) => planOf(request)),
    start: vi.fn(),
    stop: vi.fn(),
    list: vi.fn(async () => []),
    onChange: () => () => {},
    ...train,
  };
  const issue = data.issues.find((i) => i.id === issueId) as unknown as Issue;
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/issues", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PlanHostProvider value={{ train: host, openReview: vi.fn() }}>
            <WindowBoardProvider>
              <WindowCardAction issue={issue} />
            </WindowBoardProvider>
          </PlanHostProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return host;
}

const merge = () => screen.queryByRole("button", { name: /merge/i });

afterEach(() => {
  vi.unstubAllGlobals();
  useDiscussionStore.setState((s) => ({ settings: { ...s.settings, holdToMerge: true } }));
});

describe("merging from a board card", () => {
  it("says where it merges and what it waits for, then offers the hold", async () => {
    mount("c31");
    expect(await screen.findByRole("button", { name: "Hold to merge" })).toBeTruthy();
    expect(screen.getByText("Merges into next, after build and test")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
  });

  it("is one press when holding is turned off", async () => {
    useDiscussionStore.setState((s) => ({ settings: { ...s.settings, holdToMerge: false } }));
    mount("c31");
    expect(await screen.findByRole("button", { name: "Merge" })).toBeTruthy();
  });

  it("offers only the review while a criterion is not held, and prepares nothing", async () => {
    const host = mount("c32");
    expect(await screen.findByRole("button", { name: "Review" })).toBeTruthy();
    expect(merge()).toBeNull();
    expect(host.plan).not.toHaveBeenCalled();
  });

  it.each([
    ["refused", { refusal: { kind: "default_branch" as const, branch: "main" } }],
    ["left out", { cars: [{ number: 183, issueId: "c31", title: "", url: "", branch: "b", head: "", reason: { kind: "draft" as const }, joined: [] }] }],
  ])("offers only the review for a pull request that is %s", async (_, patch) => {
    const host = mount("c31", { plan: vi.fn(async (request) => ({ ...planOf(request), ...patch }) as TrainPlan) });
    await waitFor(() => expect(host.plan).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
    expect(merge()).toBeNull();
  });

  it("prepares no plan for a card out of sight", async () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    const host = mount("c31");
    expect(await screen.findByRole("button", { name: "Review" })).toBeTruthy();
    expect(host.plan).not.toHaveBeenCalled();
    expect(merge()).toBeNull();
  });
});
