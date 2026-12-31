import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { TrainApi, TrainPlan, TrainRequest, TrainRun } from "@multica/core/projects/train";
import { NavigationProvider } from "../../../navigation";
import { renderWithI18n } from "../../../test/i18n";
import { planData, seedPlan } from "./plan.fixture";

const api = vi.hoisted(() => ({
  updateIssue: vi.fn(async () => ({})),
  createComment: vi.fn(async () => ({})),
  previewCommentTriggers: vi.fn(async () => ({ agents: [{ id: "quinn" }] })),
  getBaseUrl: () => "",
}));
vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }) }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));

import { PlanHostProvider } from "./plan-host";
import { PlanView } from "./plan-view";

const sha = (letter: string) => letter.repeat(40);
const planOf = ({ repo, projectId, cars }: TrainRequest): TrainPlan => ({
  repo,
  projectId,
  target: "next",
  targetSha: sha("e"),
  squash: false,
  checks: ["build", "test"],
  refusal: null,
  cars: cars.map(({ number, issueId }, i) => ({
    number, issueId, title: `Change ${number}`, url: "", branch: `b${number}`, head: sha("abcd"[i]!), reason: null, joined: i > 0 ? ["NEWS.md"] : [],
  })),
});
const runOf = (patch: Partial<TrainRun>): TrainRun => ({
  id: "t1", repo: "acme/shop", projectId: "shop", target: "next", squash: false, checks: ["build", "test"], phase: "running", startedAt: 0, endedAt: null, rounds: 1, error: "", cars: [], ...patch,
});
const carOf = (number: number, patch: object = {}): TrainRun["cars"][number] => ({
  number, issueId: `c${number - 152}`, title: `Change ${number}`, url: "", branch: `b${number}`, head: sha("a"), built: sha("b"), state: "checking", checksDone: 1, reason: null, joined: [], ...patch,
});

function mount(train: Partial<TrainApi> | null, runs: TrainRun[] = [], change?: (data: ReturnType<typeof planData>) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  const data = planData();
  change?.(data);
  seedPlan(qc, data);
  const host: TrainApi = {
    plan: vi.fn(async (request) => planOf(request)),
    start: vi.fn(async () => runOf({})),
    stop: vi.fn(async () => {}),
    list: vi.fn(async () => runs),
    onChange: () => () => {},
    ...train,
  };
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PlanHostProvider value={train ? { train: host } : {}}>
            <PlanView />
          </PlanHostProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return host;
}
const prepare = () => fireEvent.click(screen.getByRole("button", { name: "Prepare a train" }));
const order = () => [...screen.getByTestId("train-order").querySelectorAll("[data-train-car]")].map((row) => row.getAttribute("data-train-car"));

beforeEach(() => {
  vi.clearAllMocks();
  usePlanStore.setState({ hiddenTrains: [] });
});

describe("preparing a train", () => {
  it("is not offered where the app cannot run one", () => {
    mount(null);
    expect(screen.queryByRole("button", { name: "Prepare a train" })).toBeNull();
  });

  it("AC-N3-1: shows the order, each commit, the target, its checks and the files joined by rule, then starts what it showed", async () => {
    const host = mount({}, [], (data) => { data.timelines.c32 = data.timelines.c31!; });
    prepare();
    const start = await screen.findByRole("button", { name: "Merge 2 pull requests into next" });
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("aaaaaaa");
    expect(dialog.textContent).toContain("bbbbbbbBoth sides kept in NEWS.md");
    expect(dialog.textContent).toContain("To next, now at eeeeeee.");
    expect(dialog.textContent).toContain("2 checks must be green: build and test.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Move #184 up" }));
    expect(order()).toEqual(["184", "183"]);
    expect((start as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect((screen.getByRole("button", { name: /^Merge 2/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /^Merge 2/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(vi.mocked(host.start).mock.calls[0]![0].cars.map(({ number }) => number)).toEqual([184, 183]);
  });

  it("AC-N3-3: takes only what is held, and adds another one after a confirmation", async () => {
    mount({});
    prepare();
    await screen.findByRole("button", { name: "Merge 1 pull request into next" });
    expect(order()).toEqual(["183"]);
    const other = document.querySelector<HTMLElement>('[data-train-other="184"]')!;
    expect(other.textContent).toContain("7 of 8 criteria held");
    fireEvent.click(within(other).getByRole("button", { name: "Add" }));
    expect(order()).toEqual(["183"]);
    expect(other.textContent).toContain("Merge it with this train anyway?");
    fireEvent.click(within(other).getByRole("button", { name: "Add anyway" }));
    expect(order()).toEqual(["183", "184"]);
  });

  it("already takes the one chosen on the phone", async () => {
    mount({}, [], (data) => { Object.assign(data.issues.find(({ id }) => id === "c32")!, { metadata: { next_train: 184 } }); });
    prepare();
    await screen.findByRole("button", { name: "Merge 2 pull requests into next" });
    expect(order()).toEqual(["183", "184"]);
  });

  it("says when the target takes squashes only", async () => {
    mount({ plan: async (request) => ({ ...planOf(request), squash: true }) });
    prepare();
    await screen.findByRole("button", { name: /^Merge 1/ });
    expect(screen.getByRole("dialog").textContent).toContain("next keeps no merge commit: each pull request is squashed, and checked once the one before is in.");
  });

  it("AC-N3-2: says why no train can go there, and starts nothing", async () => {
    mount({ plan: async (request) => ({ ...planOf(request), refusal: { kind: "default_branch", branch: "main" } }) });
    prepare();
    expect((await screen.findByRole("alert")).textContent).toBe("main is the default branch of the repository: no train goes there.");
    expect((screen.getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the train again when something changed before the click", async () => {
    const host = mount({ start: async () => { throw new Error("Error invoking remote method 'fork-train:start': Error: changed"); } });
    prepare();
    fireEvent.click(await screen.findByRole("button", { name: /^Merge 1/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Something changed since it was shown.");
    await waitFor(() => expect(host.plan).toHaveBeenCalledTimes(2));
  });
});

describe("a train under way", () => {
  it("says where each one is, and stops when asked", async () => {
    const host = mount({}, [runOf({ cars: [carOf(182, { state: "merged" }), carOf(183), carOf(184, { state: "out", reason: { kind: "behind", number: 183 } })] })]);
    const strip = await screen.findByTestId("plan-train");
    expect(strip.textContent).toContain("Train to next under way, merged: 1 of 3");
    expect(strip.textContent).toContain("Checks: 1 of 2");
    expect(strip.textContent).toContain("Built on #183, which left the train.");
    expect(screen.queryByRole("button", { name: "Prepare a train" })).toBeNull();
    fireEvent.click(within(strip).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(host.stop).toHaveBeenCalledWith("t1"));
  });

  it("sends one back with the exact text, only after the second click", async () => {
    mount({}, [runOf({ phase: "done", cars: [carOf(183, { state: "out", reason: { kind: "conflict", files: ["page.txt"], with: 182 } })] })]);
    fireEvent.click(await screen.findByRole("button", { name: "Send back" }));
    const text = screen.getByTestId("train-back-text").textContent!;
    expect(text).toContain("Its merge stops on page.txt, against PR #182.");
    expect(api.createComment).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Send back" }));
    await screen.findByText("Sent back");
    expect(api.createComment).toHaveBeenCalledTimes(1);
    expect((api.createComment.mock.calls[0] as unknown[])[0]).toBe("c31");
    // The step has nowhere to send it back to: the comment calls the agent before it,
    // loud, since nothing else starts a run.
    expect((api.createComment.mock.calls[0] as unknown[])[1]).toContain("mention://agent/quinn");
    expect((api.createComment.mock.calls[0] as unknown[])[5]).toBeUndefined();
    expect(api.updateIssue).not.toHaveBeenCalled();
  });

  it("moves one back with a comment that wakes nobody, so the move gives the one run", async () => {
    mount({}, [runOf({ phase: "done", cars: [carOf(183, { state: "out", reason: { kind: "conflict", files: ["page.txt"], with: 182 } })] })], (data) => {
      Object.assign(data.workflow.steps.find((step) => step.status_key === "read")!, { back_status_key: "making" });
      Object.assign(data.issues.find(({ id }) => id === "c31")!, { assignee_type: "agent", assignee_id: "ada" });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Send back" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Send back, Kit starts" }));
    await screen.findByText("Sent back");
    // Whom the server says it would wake, and the one that holds the task.
    expect((api.createComment.mock.calls[0] as unknown[])[5]).toEqual(["quinn", "ada"]);
    expect((api.createComment.mock.calls[0] as unknown[])[7]).toBe("train-back-t1-183");
    expect(api.updateIssue).toHaveBeenCalledWith("c31", { status: "making" });
  });

  it("puts an ended one away", async () => {
    mount({}, [runOf({ phase: "done", cars: [carOf(183, { state: "merged" })] })]);
    fireEvent.click(await screen.findByRole("button", { name: "Put away" }));
    expect(screen.queryByTestId("plan-train")).toBeNull();
  });
});
