// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshFactoryOnEvent } from "@multica/core/factory/realtime";
import { renderWithI18n } from "../../test/i18n";
import { TaskStrip, TaskStripView, type StripTask } from "./task-strip";
import { factoryTask, renderInWorkspace, status, workflow, WS } from "./test-support";

const server = vi.hoisted(() => ({
  getIssue: vi.fn(),
  listIssueWorkflows: vi.fn(),
  listIssueStatuses: vi.fn(),
  listProjects: vi.fn(),
  getProjectPipeline: vi.fn(),
  getFactoryLive: vi.fn(),
  listFactoryTasks: vi.fn(),
  listAgents: vi.fn(),
  listMembers: vi.fn(),
  listSquads: vi.fn(),
}));

vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: server }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("../../common/actor-avatar", () => ({
  ActorAvatar: ({ actorId }: { actorId: string }) => <span data-testid="light">{actorId}</span>,
}));
// The task's own menu is another surface's: here, only that it opens for the task.
vi.mock("../../issues/actions/use-issue-actions", () => ({ useIssueActions: () => ({}) }));
vi.mock("../../issues/actions/issue-actions-menu-items", () => ({
  contextPrimitives: {},
  IssueActionsMenuItems: ({ issue }: { issue: { identifier: string } }) => <div>menu of {issue.identifier}</div>,
}));

// The row is only drawn where there is room, and jsdom has none.
let width: ReturnType<typeof vi.spyOn>;
beforeAll(() => {
  width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1200);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(84);
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, options?: ScrollToOptions | number) {
    if (typeof options !== "number" && options?.left !== undefined) this.scrollLeft = options.left;
  } as typeof HTMLElement.prototype.scrollTo;
});
afterAll(() => {
  width.mockRestore();
  vi.restoreAllMocks();
});
afterEach(cleanup);

const task = (n: number, more: Partial<StripTask> = {}): StripTask => ({
  id: `task-${n}`,
  identifier: `ABC-${n}`,
  title: `Synthetic task ${n}`,
  stepName: "Make",
  step: 1,
  holder: { name: "Maker", actor: { type: "agent", id: "agent-1" } },
  failed: false,
  working: false,
  ...more,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => task(i + 1));

function view(tasks: StripTask[], selectedId: string | null = null) {
  const onSelect = vi.fn();
  const onReselect = vi.fn();
  renderWithI18n(
    <TaskStripView
      studio="Studio"
      tasks={tasks}
      stepCount={4}
      selectedId={selectedId}
      onSelect={onSelect}
      onReselect={onReselect}
    />,
  );
  return { onSelect, onReselect, row: screen.getByRole("listbox", { name: "Open tasks of Studio" }) };
}
const option = (id: string) => screen.getByRole("option", { name: new RegExp(`^${id},`) });

describe("TaskStripView", () => {
  it("shows one task with its step, holder, title and progress", () => {
    view([task(1)]);
    expect(screen.getByText("1 task")).toBeDefined();
    expect(screen.getByText("Studio")).toBeDefined();
    const clip = option("ABC-1");
    expect(clip.getAttribute("aria-label")).toBe("ABC-1, Synthetic task 1, Make, held by Maker, step 2 of 4");
    expect(within(clip).getByTestId("light").textContent).toBe("agent-1");
    expect([...clip.querySelectorAll("[data-part]")].map((i) => i.getAttribute("data-part"))).toEqual([
      "done",
      "current",
      "next",
      "next",
    ]);
  });

  it("counts the tasks that wait for the person and says You on them", () => {
    view([task(1, { holder: { name: "you", you: true } }), task(2, { failed: true }), task(3, { holder: null, step: -1 })]);
    expect(screen.getByText("3 tasks")).toBeDefined();
    expect(screen.getByText("1 for you")).toBeDefined();
    expect(within(option("ABC-1")).getByText("You")).toBeDefined();
    expect(option("ABC-2").getAttribute("aria-label")).toContain("last run failed");
    expect(option("ABC-2").querySelector('[data-slot="clip-failed"]')).not.toBeNull();
    expect(option("ABC-3").querySelector('[data-part="current"]')).toBeNull();
  });

  it("outlines the selected task, and tells a second pick from a first", () => {
    const { onSelect, onReselect } = view(many(3), "task-2");
    expect(option("ABC-2").getAttribute("aria-selected")).toBe("true");
    expect(option("ABC-2").className).toContain("border-(--clip-color)");
    fireEvent.click(option("ABC-1"));
    expect(onSelect).toHaveBeenCalledWith("task-1", expect.any(String));
    expect(onReselect).not.toHaveBeenCalled();
    fireEvent.click(option("ABC-2"));
    expect(onReselect).toHaveBeenCalledWith("task-2");
  });

  it("draws only what is on screen of 200 tasks, and keeps the selected one", () => {
    view(many(200), "task-180");
    const drawn = screen.getAllByRole("option");
    expect(drawn.length).toBeLessThan(30);
    expect(screen.getByText("200 tasks")).toBeDefined();
    expect(option("ABC-180").getAttribute("aria-posinset")).toBe("180");
    expect(option("ABC-180").getAttribute("aria-setsize")).toBe("200");
  });

  it("moves through 200 tasks with the keyboard, from one tab stop", async () => {
    const { row } = view(many(200));
    expect(screen.getAllByRole("option").filter((o) => o.tabIndex === 0)).toEqual([option("ABC-1")]);
    act(() => option("ABC-1").focus());
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(option("ABC-2")));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    await waitFor(() => expect(document.activeElement).toBe(option("ABC-200")));
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    await waitFor(() => expect(document.activeElement).toBe(option("ABC-1")));
  });
});

const studio = workflow("studio", "Studio workflow", [
  { status_key: "shape" },
  { status_key: "make" },
  { status_key: "done" },
]);

type Listed = ReturnType<typeof factoryTask>;
const answer = (tasks: Listed[], { perStep = 100, lost = 0 } = {}) => ({
  supported: true,
  workflow_id: "studio",
  lost,
  steps: ["shape", "make", "done"].map((key) => {
    const here = tasks.filter((t) => t.status_key === key);
    return { status_key: key, total: here.length, tasks: here.slice(0, perStep) };
  }),
});

function connected(selectedId: string | null = null) {
  const onSelect = vi.fn();
  const onReselect = vi.fn();
  const strip = (id: string | null) => (
    <TaskStrip projectId="project-1" workflowId="studio" selectedId={id} onSelect={onSelect} onReselect={onReselect} />
  );
  return { ...renderInWorkspace(strip(selectedId)), onSelect, onReselect };
}
const names = () => screen.getAllByRole("option").map((o) => o.getAttribute("aria-label")!.split(",")[0]);

describe("TaskStrip", () => {
  beforeEach(() => {
    server.listIssueWorkflows.mockResolvedValue({ workflows: [studio], total: 1 });
    server.listIssueStatuses.mockResolvedValue({
      statuses: [status("shape", "Shape"), status("make", "Make"), status("done", "Done", { category: "done" })],
    });
    server.getProjectPipeline.mockResolvedValue({
      studios: [{ workflow_id: "studio", name: "Making", color: "#a855f7" }],
    });
    server.listAgents.mockResolvedValue([{ id: "agent-1", name: "Maker" }]);
    server.listMembers.mockResolvedValue([]);
    server.listSquads.mockResolvedValue([]);
    server.listProjects.mockResolvedValue({ projects: [] });
    server.getFactoryLive.mockReset();
    server.listFactoryTasks.mockReset();
  });

  it("orders open tasks by step then as the factory lists them, and leaves the finished ones", async () => {
    server.getFactoryLive.mockResolvedValue(
      answer([factoryTask(3, "make", { state: "waits" }), factoryTask(1, "make"), factoryTask(2, "shape"), factoryTask(9, "done")]),
    );
    connected();
    await screen.findByText("3 tasks");
    expect(names()).toEqual(["ABC-2", "ABC-3", "ABC-1"]);
    expect(screen.getByText("1 for you")).toBeDefined();
    expect(screen.getByRole("listbox", { name: "Open tasks of Making" })).toBeDefined();
    expect(server.getFactoryLive).toHaveBeenCalledWith("ws-1", "studio", { projectId: "project-1", days: undefined, perStep: 100 }, expect.anything());
    // One read is enough while no step is over what it lists.
    expect(server.listFactoryTasks).not.toHaveBeenCalled();
  });

  it("names the person a held task waits for, and counts only mine for me", async () => {
    // A hold hands the task to the person it names, so its assignee is its holder.
    const held = (n: number, person: string) => factoryTask(n, "make", { state: "waits", assignee_type: "member", assignee_id: person });
    server.listMembers.mockResolvedValue([{ user_id: "other", name: "Robin Doe" }]);
    server.getFactoryLive.mockResolvedValue(answer([held(1, "other"), held(2, "me")]));
    connected();
    await waitFor(() => expect(option("ABC-1").getAttribute("aria-label")).toContain("held by Robin Doe"));
    expect(within(option("ABC-2")).getByText("You")).toBeDefined();
    expect(screen.getByText("1 for you")).toBeDefined();
  });

  it("is not there for a studio with nothing open", async () => {
    server.getFactoryLive.mockResolvedValue(answer([factoryTask(9, "done")]));
    const { container } = connected();
    await waitFor(() => expect(container.querySelector('[data-slot="task-strip"], [aria-hidden]')).toBeNull());
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("reads a step whole when it holds more than the live read lists, and the strays", async () => {
    const all = Array.from({ length: 200 }, (_, i) => factoryTask(i + 1, "make"));
    server.getFactoryLive.mockResolvedValue(answer(all, { lost: 1 }));
    server.listFactoryTasks.mockImplementation(async (_ws, _wf, filters: { statusKey?: string }, cursor: string | null) => {
      if (filters.statusKey !== "make") return { tasks: [factoryTask(900, "removed")], total: 1, next_cursor: null };
      return cursor ? { tasks: all.slice(120), total: 200, next_cursor: null } : { tasks: all.slice(0, 120), total: 200, next_cursor: "more" };
    });
    connected();
    await screen.findByText("201 tasks");
    expect(screen.getAllByRole("option").length).toBeLessThan(30);
  });

  it("follows a task to its next step without losing the selection or the focus", async () => {
    server.getFactoryLive.mockResolvedValue(answer([factoryTask(1, "shape"), factoryTask(2, "shape"), factoryTask(3, "make")]));
    const { client, onReselect } = connected("task-1");
    await screen.findByText("3 tasks");
    act(() => option("ABC-1").focus());

    server.getFactoryLive.mockResolvedValue(answer([factoryTask(2, "shape"), factoryTask(3, "make"), factoryTask(1, "make")]));
    // The same path a websocket event takes.
    act(() => refreshFactoryOnEvent(client, WS, "issue:updated", {}));
    await waitFor(() => expect(names()).toEqual(["ABC-2", "ABC-3", "ABC-1"]), { timeout: 3000 });
    expect(option("ABC-1").getAttribute("aria-selected")).toBe("true");
    expect(option("ABC-1").getAttribute("aria-label")).toContain("Make");
    expect(document.activeElement).toBe(option("ABC-1"));
    fireEvent.click(option("ABC-1"));
    expect(onReselect).toHaveBeenCalledWith("task-1");
  });

  it("opens the task's own menu on a right click", async () => {
    server.getFactoryLive.mockResolvedValue(answer([factoryTask(1, "shape")]));
    server.getIssue.mockResolvedValue({ id: "task-1", identifier: "ABC-1" });
    connected();
    await screen.findByText("1 task");
    fireEvent.contextMenu(option("ABC-1"), { clientX: 10, clientY: 10 });
    expect(await screen.findByText("menu of ABC-1")).toBeDefined();
    expect(server.getIssue).toHaveBeenCalledWith("task-1", expect.anything());
  });

  it("says when the tasks cannot be read", async () => {
    server.getFactoryLive.mockRejectedValue(new Error("down"));
    connected();
    expect(await screen.findByRole("button", { name: "Try again" }, { timeout: 5000 })).toBeDefined();
  });
});
