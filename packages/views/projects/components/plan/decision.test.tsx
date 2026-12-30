import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { issueKeys } from "@multica/core/issues/queries";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { NavigationProvider } from "../../../navigation";
import { renderWithI18n } from "../../../test/i18n";
import { planData, seedPlan, WS } from "./plan.fixture";

const api = vi.hoisted(() => ({
  updateIssue: vi.fn(async (_id: string, _patch: object) => ({})),
  createComment: vi.fn(async (..._args: unknown[]) => ({})),
  previewCommentTriggers: vi.fn(async () => ({ agents: [{ id: "ada" }] })),
  listLabels: vi.fn(async () => ({ labels: [{ id: "l1", name: "bug" }], total: 1 })),
  createLabel: vi.fn(async (_label: object) => ({})),
  getBaseUrl: () => "",
}));
vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }) }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));

import { PlanView } from "./plan-view";
import { PlanWatcher } from "./plan-watcher";

const QUESTION = "How long do we keep a cart?\n\n## Choices\n\n- A day\n- A **week**\n";

/** EX-50 holds EX-13, EX-14 and EX-41, which is in the backlog. EX-14 waits for EX-13 too. */
function mount(ui: React.ReactElement, description = QUESTION, assignee: object = { assignee_type: "agent", assignee_id: "ada" }) {
  const data = planData();
  const blocker = { id: "c50", identifier: "EX-50", title: "Shop: How long", status: "making", via: "manual", closed: false };
  for (const issue of data.issues as unknown as { number: number; blocked_by: object[]; blocked_count: number }[]) {
    if (![13, 14, 41].includes(issue.number)) continue;
    issue.blocked_by = [...issue.blocked_by, blocker];
    issue.blocked_count += 1;
  }
  const decision = { ...data.issues[0]!, id: "c50", number: 50, identifier: "EX-50", title: "Shop: How long", status: "making", labels: [{ name: "Decision" }], blocked_by: [], blocked_count: 0, ...assignee };
  data.issues.push(decision as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  seedPlan(qc, data);
  qc.setQueryData(issueKeys.detail(WS, "c50"), { ...decision, description });
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  return renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>{ui}</NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
}
const row = () => document.querySelector<HTMLElement>('[data-plan-ask="decide"]')!;
const open = () => fireEvent.click(within(row()).getByRole("button", { name: "Decide" }));

beforeEach(() => {
  vi.clearAllMocks();
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, notices: {}, restarted: {}, madeLabels: {} });
});

it("AC-P2-1: shows a decision with its choices and the cards it holds", () => {
  mount(<PlanView />);
  expect(row().textContent).toContain("Decide EX-50 How longA day / A weekFrees 2 tasks.");
  open();
  expect(within(row()).getAllByRole("radio").map((r) => r.closest("label")!.textContent)).toEqual(["A day", "A week"]);
  // AC-P2-4: what is freed, and what stays in the backlog.
  expect(row().textContent).toContain("Frees EX-13, EX-41 (stays in the backlog)");
  expect(row().textContent).toContain("Still held by something else: EX-14");
});

it("does not ask a member what is assigned to another one", () => {
  mount(<PlanView />, QUESTION, { assignee_type: "member", assignee_id: "someone" });
  expect(row()).toBeNull();
});

it("AC-P2-2, AC-P2-4: posts the answer once, then closes the card, and starts nobody", async () => {
  mount(<PlanView />);
  open();
  const send = within(row()).getByRole("button", { name: "Post and close" });
  expect(send).toBeDisabled();
  fireEvent.click(within(row()).getByRole("radio", { name: "A week" }));
  expect(screen.getByTestId("decision-text").textContent).toBe("Decision: A week");
  expect(api.createComment).not.toHaveBeenCalled();
  fireEvent.click(send);
  fireEvent.click(send);
  await waitFor(() => expect(api.updateIssue).toHaveBeenCalled());
  expect(api.createComment).toHaveBeenCalledTimes(1);
  expect(api.createComment.mock.calls[0]!.slice(0, 6)).toEqual(["c50", "Decision: A week", undefined, undefined, undefined, ["ada"]]);
  expect(api.updateIssue.mock.calls).toEqual([["c50", { status: "live" }]]);
});

it("AC-P2-3: keeps the card open when closing fails, and does not post twice", async () => {
  api.updateIssue.mockRejectedValueOnce(new Error("busy"));
  mount(<PlanView />);
  open();
  fireEvent.click(within(row()).getByRole("radio", { name: "A day" }));
  fireEvent.click(within(row()).getByRole("button", { name: "Post and close" }));
  expect(await within(row()).findByRole("alert")).toHaveTextContent("Your answer is posted, but the task is still open. busy");
  fireEvent.click(within(row()).getByRole("button", { name: "Close the task" }));
  await waitFor(() => expect(api.updateIssue).toHaveBeenCalledTimes(2));
  expect(api.createComment).toHaveBeenCalledTimes(1);
});

it("AC-P2-5: takes a free answer when no choice is listed", async () => {
  mount(<PlanView />, "How long do we keep a cart?");
  open();
  expect(within(row()).queryByRole("radio")).toBeNull();
  fireEvent.change(within(row()).getByRole("textbox", { name: "Your answer" }), { target: { value: "Ten days" } });
  fireEvent.click(within(row()).getByRole("button", { name: "Post and close" }));
  await waitFor(() => expect(api.createComment.mock.calls[0]?.[1]).toBe("Decision: Ten days"));
});

it("makes the label once, and not again after a person deleted it", async () => {
  mount(<PlanWatcher />).unmount();
  await waitFor(() => expect(usePlanStore.getState().madeLabels).toEqual({ ws: "decision" }));
  expect(api.createLabel).toHaveBeenCalledTimes(1);
  expect(api.createLabel.mock.calls[0]![0]).toMatchObject({ name: "decision" });
  mount(<PlanWatcher />);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(api.createLabel).toHaveBeenCalledTimes(1);
});
