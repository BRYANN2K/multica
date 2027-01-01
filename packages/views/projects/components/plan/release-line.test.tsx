import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { projectResourcesOptions } from "@multica/core/projects";
import type { ReleaseBranch, ReleaseBranches } from "@multica/core/projects/branches";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { ReleaseBlock } from "../../../panel/blocks/release";
import { NavigationProvider } from "../../../navigation";
import { renderWithI18n } from "../../../test/i18n";
import { planData, seedPlan, WS } from "./plan.fixture";

const api = vi.hoisted(() => ({
  createIssue: vi.fn(async (_card: object) => ({ id: "new" })),
  setIssueMetadata: vi.fn(async (..._args: unknown[]) => ({})),
  listLabels: vi.fn(async () => ({ labels: [], total: 0 })),
  getBaseUrl: () => "",
}));
vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }) }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));

import { PlanHostProvider } from "./plan-host";
import { PlanSettingsPage } from "./plan-settings";
import { PlanView } from "./plan-view";

const HOUR = 3600_000;
const branch = (name: string, letter: string, hours: number, behind: ReleaseBranch["behind"]): ReleaseBranch => ({ name, commit: letter.repeat(40), at: Date.now() - hours * HOUR, behind });
const STATE: ReleaseBranches = {
  here: true, offline: null, readAt: Date.now(),
  branches: [
    branch("next", "a", 1, null),
    branch("trial", "b", 48, { pulls: [{ number: 12, title: "Keep the cart" }, { number: 9, title: "Pay once" }], others: 1 }),
    branch("shop", "c", 240, { pulls: [{ number: 7, title: "Receipts" }], others: 0 }),
  ],
};

function mount(state: ReleaseBranches | Error, change: (data: ReturnType<typeof planData>) => void = () => {}, settings = false) {
  const data = planData();
  change(data);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  seedPlan(qc, data);
  qc.setQueryData(projectResourcesOptions(WS, "shop").queryKey, { resources: [{ resource_type: "github_repo", resource_ref: { url: "https://github.com/acme/shop.git" } }], total: 1 } as never);
  const readBranches = vi.fn(async () => {
    if (state instanceof Error) throw state;
    return state;
  });
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PlanHostProvider value={{ readBranches }}>
            {settings && <PlanSettingsPage />}
            {settings && <ReleaseBlock block={{ id: "delivery", type: "release", size: "full" }} />}
            <PlanView />
          </PlanHostProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return readBranches;
}
const line = () => screen.findByTestId("release-line");

beforeEach(() => {
  vi.clearAllMocks();
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, pipelines: {}, notices: {}, restarted: {}, madeLabels: {} });
  usePlanStore.getState().setPipeline(WS, "shop", "acme/shop", "next, trial, shop");
});

it("AC-P3-1: shows each branch with its last arrival and what it waits for", async () => {
  const read = mount(STATE);
  const text = (await line()).textContent!;
  expect(read).toHaveBeenCalledWith("acme/shop", ["next", "trial", "shop"]);
  expect(text).toMatch(/next1h ago/);
  expect(text).toMatch(/trial2d ago2 PRs behind, 1 other commit/);
  expect(text).toMatch(/shop10d ago1 PR behind/);
  // Only the one in the middle is promoted to from here.
  expect(within(await line()).getAllByRole("button")).toHaveLength(1);
});

it("shows nothing for a single branch", async () => {
  const read = mount({ ...STATE, branches: STATE.branches.slice(0, 1) });
  await waitFor(() => expect(read).toHaveBeenCalled());
  expect(screen.queryByTestId("release-line")).toBeNull();
});

it("AC-P3-2: says when the repository is not here, and when the state is old", async () => {
  mount({ here: false, branches: [], offline: null, readAt: null });
  expect(await line()).toHaveTextContent("acme/shop is not on this computer: its branches cannot be read.");
});

it("AC-P3-2: keeps the last known state with its time", async () => {
  mount({ ...STATE, offline: "no route", readAt: Date.now() - 5 * HOUR });
  expect(await line()).toHaveTextContent(/2 PRs behind.*The remote does not answer\. State of .+\./);
});

it("says why the branches could not be read", async () => {
  mount(new Error("git is missing"));
  expect(await line()).toHaveTextContent("The branches of acme/shop could not be read. git is missing");
});

it("AC-P3-3, AC-P3-4: lists what would leave, then makes one card for the first agent", async () => {
  mount(STATE);
  fireEvent.click(within(await line()).getByRole("button", { name: "Promote..." }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["#12Keep the cart", "#9Pay once", "1 other commit"]);
  expect(api.createIssue).not.toHaveBeenCalled();
  const make = within(dialog).getByRole("button", { name: "Create the task" });
  fireEvent.click(make);
  fireEvent.click(make);
  await waitFor(() => expect(api.setIssueMetadata).toHaveBeenCalledWith("new", "promotion", "acme/shop next trial"));
  expect(api.createIssue).toHaveBeenCalledTimes(1);
  const card = api.createIssue.mock.calls[0]![0] as { description: string };
  expect(card).toMatchObject({ title: "Promote next to trial", project_id: "shop", status: "idea", assignee_type: "agent", assignee_id: "ada" });
  for (const part of ["[#12](https://github.com/acme/shop/pull/12) Keep the cart", "#9", "1 other commit", "a".repeat(40), "b".repeat(40), "Do not merge it before a person writes it"]) expect(card.description).toContain(part);
});

it("makes no second card when marking the first one fails", async () => {
  api.setIssueMetadata.mockRejectedValueOnce(new Error("busy"));
  mount(STATE);
  fireEvent.click(within(await line()).getByRole("button", { name: "Promote..." }));
  fireEvent.click(screen.getByRole("button", { name: "Create the task" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The task exists");
  fireEvent.click(screen.getByRole("button", { name: "Create the task" }));
  await waitFor(() => expect(api.setIssueMetadata).toHaveBeenCalledTimes(2));
  expect(api.createIssue).toHaveBeenCalledTimes(1);
});

it.each([
  ["its mark", { metadata: { promotion: "acme/shop next trial" } }],
  ["its title, when it has no mark", { title: "Promote next to trial" }],
])("AC-P3-5: links to the open card, known by %s", async (_how, more) => {
  mount(STATE, (data) => Object.assign(data.issues[8]!, more));
  expect(within(await line()).getByRole("link")).toHaveTextContent("Being promoted: EX-21");
  expect(within(await line()).queryByRole("button")).toBeNull();
});

it("never reads an unconfigured repository, even with a legacy setting or another pipeline", async () => {
  const { setPipeline, changeSettings } = usePlanStore.getState();
  setPipeline(WS, "shop", "acme/shop", "");
  setPipeline(WS, "shop", "acme/other", "start, end");
  setPipeline(WS, "other", "acme/shop", "start, end");
  setPipeline("other", "shop", "acme/shop", "start, end");
  changeSettings({ releaseBranches: "old, value" });
  const read = mount(STATE, undefined, true);
  expect(await screen.findByLabelText("acme/shop")).toHaveValue("");
  expect(read).not.toHaveBeenCalled();
  act(() => setPipeline(WS, "shop", "acme/shop", "next, trial, shop"));
  await line();
  expect(screen.getByRole("region", { name: "Delivery" })).toBeTruthy();
  const field = screen.getByLabelText("acme/shop");
  fireEvent.change(field, { target: { value: "" } });
  fireEvent.blur(field);
  expect(screen.queryByTestId("release-line")).toBeNull();
  expect(screen.queryByRole("region", { name: "Delivery" })).toBeNull();
  expect(field).toHaveValue("");
  expect(read).toHaveBeenCalledTimes(1);
});
