// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../../test/i18n";
import { StepBar, StepBarView, type StepBarStep } from "./step-bar";
import { renderInWorkspace, status, workflow } from "./fixtures";

const server = vi.hoisted(() => ({
  getIssue: vi.fn(),
  listTimeline: vi.fn(),
  listIssueWorkflows: vi.fn(),
  listIssueStatuses: vi.fn(),
  listProjects: vi.fn(),
  getIssueCardFacts: vi.fn(),
  getProjectPipeline: vi.fn(),
  listAgents: vi.fn(),
  listAgentNames: vi.fn(),
  listMembers: vi.fn(),
  listSquads: vi.fn(),
}));

vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: server }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: (_: string, id: string) => id }) }));
vi.mock("../../common/actor-avatar", () => ({
  ActorAvatar: ({ actorId }: { actorId: string }) => <span data-testid="light">{actorId}</span>,
}));

afterEach(cleanup);

const item = (n: number, state: StepBarStep["state"], more: Partial<StepBarStep> = {}): StepBarStep => ({
  key: `step-${n}`,
  name: `Step ${n}`,
  category: "started",
  icon: "hammer",
  state,
  current: false,
  returns: 0,
  missing: false,
  holder: null,
  ...more,
});
const line = (n: number, at = Math.floor(n / 2)) =>
  Array.from({ length: n }, (_, i) =>
    item(i + 1, i < at ? "passed" : i === at ? "current" : "upcoming", { current: i === at }),
  );

const view = (steps: StepBarStep[], lookedAt: string | null = null) => {
  const onLook = vi.fn();
  renderWithI18n(<StepBarView identifier="ABC-1" steps={steps} lookedAt={lookedAt} onLook={onLook} />);
  return { onLook, bar: screen.getByRole("toolbar", { name: "Steps of ABC-1" }) };
};
const button = (name: RegExp) => screen.getByRole("button", { name });

describe("StepBarView", () => {
  it.each([1, 6, 12, 20])("shows %i steps in one row that scrolls and never wraps", (n) => {
    const { bar } = view(line(n));
    expect(within(bar).getAllByRole("button")).toHaveLength(n);
    expect(bar.className).toContain("overflow-x-auto");
    expect(bar.className).not.toContain("flex-wrap");
    for (const b of within(bar).getAllByRole("button")) expect(b.className).toContain("whitespace-nowrap");
    expect(bar.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
  });

  it("says each state and holder in the accessible name and the tooltip", () => {
    view([
      item(1, "passed", { holder: { name: "Agent A", actor: { type: "agent", id: "a" } } }),
      item(2, "skipped"),
      item(3, "optional", { condition: "when a screen changes" }),
      item(4, "current", { current: true, holder: { name: "Agent B", actor: { type: "agent", id: "b" } } }),
      item(5, "upcoming", { holder: { name: "you", you: true } }),
    ]);
    expect(button(/Step 1, passed, handled by Agent A/)).toBeDefined();
    const skipped = button(/Step 2, skipped by its lane/);
    // Icon only: the name is in the tooltip.
    expect(skipped.textContent).toBe("");
    expect(skipped.title).toContain("Step 2");
    expect(button(/Step 3, optional, when a screen changes/)).toBeDefined();
    const current = button(/Step 4, current step, held by Agent B/);
    expect(within(current).getByTestId("light").textContent).toBe("b");
    expect(button(/Step 5, to come, held by you/)).toBeDefined();
  });

  it.each([
    ["waiting", /current step, waiting for you/, "text-warning"],
    ["held", /current step, held, waiting for you/, "text-warning"],
    ["blocked", /current step, blocked/, "text-status-blocked"],
    ["failed", /current step, last run failed/, "text-destructive"],
  ] as const)("shows a current step that is %s", (state, name, tone) => {
    view([item(1, state, { current: true, holder: { name: "you", you: true } })]);
    const current = button(name);
    expect(current.className).toContain(tone);
    expect(current.dataset.state).toBe(state);
  });

  it("names who a step waits for, the returns and a step the workflow no longer has", () => {
    view([
      item(1, "waiting", { current: true, returns: 2, missing: true, holder: { name: "Sam", actor: { type: "member", id: "s" } } }),
    ]);
    const current = button(/current step, waiting for Sam, sent back here 2 times, no longer in the workflow/);
    expect(current.querySelector('[data-slot="step-returns"]')?.textContent).toBe("2");
  });

  it("opens a passed step, comes back from the current one and ignores the others", () => {
    const { onLook } = view(line(4, 2), "step-1");
    expect(button(/Step 1,/).getAttribute("aria-pressed")).toBe("true");
    expect(button(/Step 1,/).dataset.looked).toBeDefined();
    // The task's own step stays the current one.
    expect(button(/Step 3,/).getAttribute("aria-current")).toBe("step");
    fireEvent.click(button(/Step 2,/));
    expect(onLook).toHaveBeenLastCalledWith("step-2");
    fireEvent.click(button(/Step 3,/));
    expect(onLook).toHaveBeenLastCalledWith(null);
    onLook.mockClear();
    expect(button(/Step 4,/).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button(/Step 4,/));
    expect(onLook).not.toHaveBeenCalled();
  });

  it("moves across every step with the arrows, from one tab stop", () => {
    view(line(6, 2));
    const all = screen.getAllByRole("button");
    expect(all.filter((b) => b.tabIndex === 0)).toEqual([all[2]]);
    act(() => all[2]!.focus());
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(all[3]);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(all[5]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(all[5]);
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(all[0]);
    expect(all.filter((b) => b.tabIndex === 0)).toEqual([all[0]]);
  });

  it("keeps the step looked at in the middle of a long bar", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    const own = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
    const left = vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(1000);
    const { bar } = view(line(20));
    expect(bar.scrollLeft).toBe(850);
    for (const spy of [width, own, left]) spy.mockRestore();
  });
});

const studio = workflow(
  "studio",
  "Studio",
  [
    { status_key: "shape", handler: { type: "agent", id: "agent-1" } },
    { status_key: "audit", lane_keys: ["full"] },
    { status_key: "make", handler: { type: "agent", id: "agent-2" } },
    { status_key: "check" },
    { status_key: "ship", handler: { type: "member", id: "me" } },
  ],
  { lanes: [{ key: "full", name: "Full" }, { key: "quick", name: "Quick" }], default_lane_key: "full" },
);

const moved = (from: string, to: string, hour: number) => ({
  id: `${from}-${to}-${hour}`,
  type: "activity",
  action: "status_changed",
  actor_type: "agent",
  actor_id: "agent-1",
  created_at: `2027-01-01T${String(hour).padStart(2, "0")}:00:00Z`,
  details: { from, to },
});

const issue = (more: Record<string, unknown> = {}) => ({
  id: "issue-1",
  identifier: "ABC-1",
  workspace_id: "ws-1",
  project_id: "project-1",
  workflow_id: "studio",
  status: "make",
  lane_key: "quick",
  assignee_type: "agent",
  assignee_id: "agent-2",
  created_at: "2027-01-01T00:00:00Z",
  ...more,
});

describe("StepBar", () => {
  beforeEach(() => {
    server.getIssue.mockResolvedValue(issue());
    server.listIssueWorkflows.mockResolvedValue({ workflows: [studio], total: 1 });
    server.listIssueStatuses.mockResolvedValue({
      statuses: ["shape", "audit", "make", "check", "ship"].map((k) => status(k, k.toUpperCase())),
    });
    server.listProjects.mockResolvedValue({ projects: [{ id: "project-1", workflow_id: null }] });
    server.getProjectPipeline.mockResolvedValue({ studios: [{ workflow_id: "studio", color: "#a855f7" }] });
    server.listAgents.mockResolvedValue([{ id: "agent-2", name: "Maker" }]);
    server.listAgentNames.mockResolvedValue([]);
    server.listMembers.mockResolvedValue([]);
    server.listSquads.mockResolvedValue([]);
    server.getIssueCardFacts.mockResolvedValue({ facts: [] });
    // Sent back to "make" twice.
    server.listTimeline.mockResolvedValue([
      moved("shape", "make", 1),
      moved("make", "check", 2),
      moved("check", "make", 3),
      moved("make", "check", 4),
      moved("check", "make", 5),
    ]);
  });

  it("reads the lane, the history and the run of the task", async () => {
    server.getIssueCardFacts.mockResolvedValue({
      facts: [{ issue_id: "issue-1", run: { state: "working", agent_id: "agent-2" }, hold: null }],
    });
    const onLook = vi.fn();
    renderInWorkspace(<StepBar issueId="issue-1" lookedAt={null} onLook={onLook} />);
    const current = await screen.findByRole("button", { name: /MAKE, current step, held by Maker, sent back here 2 times/ });
    expect(within(current).getByTestId("light").textContent).toBe("agent-2");
    expect(screen.getByRole("button", { name: /AUDIT, skipped by its lane/ }).textContent).toBe("");
    expect(screen.getByRole("button", { name: /CHECK, to come/ })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /SHAPE, passed/ }));
    expect(onLook).toHaveBeenCalledWith("shape");
    await waitFor(() =>
      expect(screen.getByRole("toolbar").style.getPropertyValue("--step-color")).toContain("#a855f7"),
    );
  });

  it("names a step as its workflow does, before the name of its status", async () => {
    const steps = studio.steps as { status_key?: string }[];
    const named = { ...studio, steps: steps.map((s) => (s.status_key === "make" ? { ...s, name: "First draft", icon: "scan" } : s)) };
    server.listIssueWorkflows.mockResolvedValue({ workflows: [named], total: 1 });
    renderInWorkspace(<StepBar issueId="issue-1" lookedAt={null} onLook={() => {}} />);
    expect(await screen.findByRole("button", { name: /First draft, current step/ })).toBeDefined();
    expect(screen.queryByRole("button", { name: /MAKE/ })).toBeNull();
    expect(screen.getByRole("button", { name: /CHECK, to come/ })).toBeDefined();
  });

  it("says a held task waits for the person the hold names", async () => {
    server.getIssueCardFacts.mockResolvedValue({
      facts: [
        {
          issue_id: "issue-1",
          run: { state: "waits", agent_id: null },
          hold: { reason: "returns_limit", status_key: "make", returns: 3, max_returns: 2, person_id: "me" },
        },
      ],
    });
    renderInWorkspace(<StepBar issueId="issue-1" lookedAt={null} onLook={() => {}} />);
    expect(await screen.findByRole("button", { name: /MAKE, current step, held, waiting for you/ })).toBeDefined();
  });

  it("checks a finished task, not a cancelled one", async () => {
    server.getIssue.mockResolvedValue(issue({ status: "cancelled", status_category: "closed", assignee_type: "member", assignee_id: "me" }));
    server.listTimeline.mockResolvedValue([moved("shape", "cancelled", 1)]);
    renderInWorkspace(<StepBar issueId="issue-1" lookedAt={null} onLook={() => {}} />);
    const current = await screen.findByRole("button", { current: "step" });
    expect(current.dataset.state).toBe("current");
    expect(await screen.findByRole("button", { name: /SHAPE, passed/ })).toBeDefined();
  });

  it("keeps a task on a removed step, and one waiting on another task", async () => {
    server.getIssue.mockResolvedValue(issue({ status: "gone", blocked_by: [{ id: "x", closed: false }] }));
    server.listTimeline.mockResolvedValue([moved("shape", "gone", 1)]);
    renderInWorkspace(<StepBar issueId="issue-1" lookedAt={null} onLook={() => {}} />);
    expect(await screen.findByRole("button", { name: /current step, blocked.*no longer in the workflow/ })).toBeDefined();
    expect(await screen.findByRole("button", { name: /SHAPE, passed/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /MAKE, to come/ })).toBeDefined();
  });
});
