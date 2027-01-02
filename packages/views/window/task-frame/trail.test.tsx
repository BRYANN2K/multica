// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Trail } from "./trail";
import { renderInWorkspace, status, workflow } from "./fixtures";

const server = vi.hoisted(() => ({
  getIssue: vi.fn(),
  listIssueWorkflows: vi.fn(),
  listIssueStatuses: vi.fn(),
  listProjects: vi.fn(),
  getProjectPipeline: vi.fn(),
}));

vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: server }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));

afterEach(cleanup);

const studio = (step: string, workflowId: string, name: string) => ({
  step_key: step,
  workflow_id: workflowId,
  name,
  color: "#3b82f6",
  icon: "hammer",
});

const task = (id: string, workflowId: string, more: Record<string, unknown> = {}) => ({
  id,
  identifier: id.toUpperCase(),
  title: `Title of ${id}`,
  project_id: "project-1",
  workflow_id: workflowId,
  parent_issue_id: null,
  ...more,
});

let tasks: Record<string, ReturnType<typeof task>>;

beforeEach(() => {
  server.getIssue.mockReset();
  server.getIssue.mockImplementation(async (id: string) => {
    if (!tasks[id]) throw new Error("not found");
    return tasks[id];
  });
  server.listIssueWorkflows.mockResolvedValue({
    workflows: [workflow("w-first", "First", []), workflow("w-second", "Second", []), workflow("w-third", "Third", [])],
    total: 3,
  });
  server.listProjects.mockResolvedValue({ projects: [{ id: "project-1", workflow_id: null }] });
  server.listIssueStatuses.mockResolvedValue({ statuses: [status("p1", "One"), status("p2", "Two"), status("p3", "Three")] });
  server.getProjectPipeline.mockResolvedValue({
    studios: [studio("p1", "w-first", "One"), studio("p2", "w-second", "Two"), studio("p3", "w-third", "Three")],
  });
});

const show = (onOpen = vi.fn()) => ({ onOpen, ...renderInWorkspace(<Trail issueId="abc-3" onOpen={onOpen} />) });

describe("Trail", () => {
  it("reports the task a passed studio left, and says when there is none", async () => {
    // Continued from a task of the first studio; nothing of the second.
    tasks = {
      "abc-3": task("abc-3", "w-third", { parent_issue_id: "abc-1" }),
      "abc-1": task("abc-1", "w-first"),
    };
    const { onOpen } = show();
    const one = await screen.findByRole("button", { name: "One: passed, came from ABC-1 Title of abc-1" }, { timeout: 10_000 });
    const two = screen.getByRole("button", { name: "Two: passed, no linked task" });
    const three = screen.getByRole("button", { name: "Three: current" });
    expect(three.getAttribute("aria-current")).toBe("step");
    fireEvent.click(one);
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ workflowId: "w-first", from: expect.objectContaining({ id: "abc-1" }) }));
    fireEvent.click(two);
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ workflowId: "w-second", from: null }));
    onOpen.mockClear();
    fireEvent.click(three);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("follows the line back through the studios, and stops at a task it cannot read", async () => {
    tasks = {
      "abc-3": task("abc-3", "w-third", {
        parent_issue_id: "unused",
        source_context: { snapshot: { source_issue: { id: "abc-2" } } },
      }),
      "abc-2": task("abc-2", "w-second", { parent_issue_id: "private" }),
    };
    show();
    expect(await screen.findByRole("button", { name: /Two: passed, came from ABC-2/ })).toBeDefined();
    expect(screen.getByRole("button", { name: "One: passed, no linked task" })).toBeDefined();
  });

  it("shows what comes after, and moves with the arrows", async () => {
    tasks = { "abc-3": task("abc-3", "w-first") };
    show();
    const two = await screen.findByRole("button", { name: "Two: to come" });
    const one = screen.getByRole("button", { name: "One: current" });
    expect(one.tabIndex).toBe(0);
    act(() => one.focus());
    fireEvent.keyDown(one, { key: "ArrowRight" });
    expect(document.activeElement).toBe(two);
    // Nothing is looked up for the first studio.
    expect(server.getIssue).toHaveBeenCalledTimes(1);
  });

  it("is not there for a task outside the pipeline's studios", async () => {
    tasks = { "abc-3": task("abc-3", "w-other") };
    show();
    await waitFor(() => expect(server.getProjectPipeline).toHaveBeenCalled());
    expect(screen.queryByRole("toolbar")).toBeNull();
  });
});
