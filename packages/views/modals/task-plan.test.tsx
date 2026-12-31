import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithI18n } from "../test/i18n";
import { TaskPlan, type TaskPlanProps } from "./task-plan";

const data = vi.hoisted(() => ({
  workflows: [] as Record<string, unknown>[],
  projects: [] as Record<string, unknown>[],
  runs: 1,
  online: true,
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: data.projects, isSuccess: true }),
  onlineManager: { subscribe: () => () => {}, isOnline: () => data.online },
}));
vi.mock("@multica/core/auth", () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: "u1" } }),
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/issue-workflows", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/issue-workflows")>()),
  useIssueWorkflows: () => ({ workflows: data.workflows }),
}));
vi.mock("@multica/core/issue-statuses/hooks", () => ({
  useIssueStatuses: () => ({ isParked: (status: string) => status === "backlog" }),
}));
vi.mock("@multica/core/projects", () => ({ recentProjectIds: () => [], recordProjectUse: vi.fn() }));
vi.mock("@multica/core/projects/queries", () => ({ projectListOptions: () => ({}) }));
vi.mock("@multica/core/workspace/hooks", () => ({
  useActorName: () => ({
    getActorName: (_type: string, id: string) => ({ a1: "Ada", a2: "Kit", s1: "Crew", u2: "Noor" })[id] ?? id,
  }),
}));
vi.mock("../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("../issues/components", () => ({ StatusPicker: () => null }));
vi.mock("../issues/hooks/use-issue-trigger-preview", () => ({
  useIssueTriggerPreview: () => ({ totalCount: data.runs, isLoading: false }),
}));
vi.mock("../issues/utils/status-label", () => ({
  useStatusLabel: () => (status: string) => ({ todo: "Todo", backlog: "Backlog" })[status] ?? status,
}));
vi.mock("../projects/components/project-picker", () => ({ ProjectPicker: () => null }));
vi.mock("./quick-assignee-bar", () => ({ QuickAssigneeBar: () => null }));

const step = (type: string, id: string | null = null) => ({ status_key: "todo", handler: { type, id }, instructions: "" });
const workflow = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  is_default: false,
  steps: [],
  project_ids: [],
  ...over,
});
const project = (id: string, title: string, workflowId: string | null = null) => ({
  id,
  title,
  workflow_id: workflowId,
  archived_at: null,
  lead_type: null,
  lead_id: null,
});

function show(over: Partial<TaskPlanProps> = {}) {
  const props: TaskPlanProps = {
    projectId: undefined,
    projectOrigin: null,
    onProjectChange: vi.fn(),
    onProjectSeed: vi.fn(),
    status: "todo",
    statusOrigin: "default",
    onStatusChange: vi.fn(),
    assigneeType: undefined,
    assigneeId: undefined,
    assigneeOrigin: null,
    onAssigneeChange: vi.fn(),
    onDropRemembered: vi.fn(),
    screenFactoryId: undefined,
    ...over,
  };
  renderWithI18n(<TaskPlan {...props} />);
  return props;
}

const who = () => screen.getByTestId("task-who-starts").textContent;

beforeEach(() => {
  data.workflows = [workflow("default", "Default", { is_default: true }), workflow("ship", "Ship"), workflow("write", "Write")];
  data.projects = [project("p1", "Shop", "ship")];
  data.runs = 1;
  data.online = true;
});

describe("TaskPlan: project and factory", () => {
  it("says the project wins over the factory on screen, and offers one of that factory", async () => {
    data.projects = [project("p1", "Shop", "ship"), project("p2", "Blog", "write")];
    const user = userEvent.setup();
    const props = show({ projectId: "p1", screenFactoryId: "write" });
    expect(screen.getByText(/The project wins: this task goes to “Ship”, not to “Write”/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Use Blog" }));
    expect(props.onProjectChange).toHaveBeenCalledWith("p2");
  });

  it("picks a project of the factory on screen, and says so", () => {
    const props = show({ screenFactoryId: "ship" });
    expect(props.onProjectSeed).toHaveBeenCalledWith("p1");
  });

  it("says when the factory on screen has no project, and picks none", () => {
    const props = show({ screenFactoryId: "write" });
    expect(props.onProjectSeed).not.toHaveBeenCalled();
    expect(screen.getByText(/“Write” has no project yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("lets a remembered assignee give way to the step's handler", () => {
    data.workflows = [workflow("ship", "Ship", { is_default: true, steps: [step("agent", "a1")] })];
    const props = show({ projectId: "p1", assigneeType: "agent", assigneeId: "a2", assigneeOrigin: "last" });
    expect(props.onDropRemembered).toHaveBeenCalled();
  });

  it("keeps an assignee the person chose", () => {
    data.workflows = [workflow("ship", "Ship", { is_default: true, steps: [step("agent", "a1")] })];
    const props = show({ projectId: "p1", assigneeType: "agent", assigneeId: "a2" });
    expect(props.onDropRemembered).not.toHaveBeenCalled();
  });
});

describe("TaskPlan: offline", () => {
  it("says the task waits for the connection, only while offline", () => {
    show();
    expect(screen.queryByText(/Offline/)).toBeNull();
    data.online = false;
    show();
    expect(screen.getByText("Offline: the task is created when the connection is back.")).toBeTruthy();
  });
});

describe("TaskPlan: who starts", () => {
  it("nobody, without a project or an assignee", () => {
    show();
    expect(who()).toBe("Nobody starts: it waits in “Todo”.");
  });

  it("the agent or the squad the step hands over to", () => {
    data.workflows = [workflow("ship", "Ship", { is_default: true, steps: [step("agent", "a1")] })];
    show({ projectId: "p1" });
    expect(who()).toBe("Ada starts right away: the factory hands “Todo” to them.");
  });

  it("a squad the step hands over to", () => {
    data.workflows = [workflow("ship", "Ship", { is_default: true, steps: [step("squad", "s1")] })];
    show({ projectId: "p1" });
    expect(who()).toBe("Crew shares the work out right away: the factory hands “Todo” to them.");
  });

  it.each([
    ["agent", "a2", "Kit starts right away."],
    ["squad", "s1", "Crew shares the work out right away."],
  ] as const)("an assigned %s, when the server says a run starts", (assigneeType, assigneeId, text) => {
    show({ assigneeType, assigneeId });
    expect(who()).toBe(text);
  });

  it("an assigned agent the server starts no run for", () => {
    data.runs = 0;
    show({ assigneeType: "agent", assigneeId: "a2" });
    expect(who()).toBe("Kit is assigned, but no run starts.");
  });

  it.each([
    ["u1", "No agent starts: you take it."],
    ["u2", "No agent starts: Noor takes it."],
  ])("a member (%s) takes it", (assigneeId, text) => {
    show({ assigneeType: "member", assigneeId });
    expect(who()).toBe(text);
  });

  it("nobody in a parked status, with a way out", async () => {
    data.workflows = [
      workflow("default", "Default", { is_default: true, steps: [{ ...step("none"), status_key: "todo" }] }),
    ];
    const user = userEvent.setup();
    const props = show({ status: "backlog", assigneeType: "agent", assigneeId: "a2" });
    expect(who()).toContain("Nobody starts: it waits in “Backlog”. Kit is assigned.");
    await user.click(screen.getByRole("button", { name: "Move to “Todo”" }));
    expect(props.onStatusChange).toHaveBeenCalledWith("todo");
  });
});
