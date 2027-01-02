import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { StudioRoute, TaskRoute } from "./routes";

const at = vi.hoisted(() => ({
  frame: "studio",
  task: { state: "none" } as Record<string, unknown>,
  studios: [] as { workflow_id: string }[],
  piped: true,
  strip: { tasks: null, isError: false } as Record<string, unknown>,
  search: "",
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<object>()),
  useQuery: (options: { queryKey: readonly unknown[] }) => ({
    isPending: false,
    data: JSON.stringify(options.queryKey).includes("pipeline")
      ? { studios: at.studios }
      : [{ id: "p", pipeline_workflow_id: at.piped ? "chain" : null }],
  }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/core/paths", async (original) => {
  const real = await original<typeof import("@multica/core/paths")>();
  return { ...real, useWorkspacePaths: () => real.paths.workspace("acme") };
});
vi.mock("@multica/core/window", () => ({ useWindowStore: (pick: (state: object) => unknown) => pick({ frame: at.frame }) }));
vi.mock("../window/frame", () => ({ useFramed: () => true }));
vi.mock("@multica/views/navigation", () => ({
  useNavigation: () => ({ push: at.push, replace: at.replace, hash: "", searchParams: new URLSearchParams(at.search) }),
}));
vi.mock("@multica/views/issues/components", () => ({ parseCommentHighlightHash: () => undefined, useCanonicalIssueUrl: () => {} }));
vi.mock("@multica/views/window/task-frame", () => ({ useStudioStrip: () => at.strip }));
vi.mock("@multica/views/window/studio-task", () => ({
  useTaskStudio: () => at.task,
  TaskMapSwitch: ({ mode, onMode }: { mode: string; onMode: (mode: string) => void }) => <button onClick={() => onMode("other")}>switch:{mode}</button>,
  StudioTaskHeader: ({ switcher, title }: { switcher: React.ReactNode; title?: string }) => <header>{switcher}{title}</header>,
}));
vi.mock("@multica/views/delivery", () => ({ PrepareVersionButton: () => null }));
vi.mock("@multica/views/dossier", () => ({
  StudioStart: ({ workflowId, projectId, startKey, onCreated }: { workflowId: string; projectId: string; startKey: string | null; onCreated: (issue: object) => void }) => (
    <button onClick={() => onCreated({ identifier: "ABC-9" })}>start:{`${projectId}:${workflowId}:${startKey}`}</button>
  ),
}));
vi.mock("@multica/views/factory", () => ({
  StudioMap: ({ lead, workflowId, onStart, onEdit, onTask }: Record<string, unknown> & { lead: React.ReactNode; onStart: (id: unknown, key?: string) => void; onEdit: () => void; onTask: (key: string) => void }) => (
    <div>
      own map{lead}
      <button onClick={() => onStart(workflowId, "audit")}>audit</button>
      <button onClick={onEdit}>edit</button>
      <button onClick={() => onTask("ABC-3")}>task</button>
    </div>
  ),
}));
vi.mock("@/pages/issue-detail-page", () => ({ IssueDetailPage: () => <p>task page</p> }));
vi.mock("@/pages/project-factory-page", () => ({ ProjectFactoryPage: ({ lead }: { lead?: React.ReactNode }) => <div>factory{lead}</div> }));
vi.mock("./studio-page", () => ({ StudioPage: ({ issue }: { issue: { identifier: string } }) => <p>studio with {issue.identifier}</p> }));

const ui = (path: string) => (
  <I18nProvider locale="en" resources={RESOURCES}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/acme/issues/:id" element={<TaskRoute />} />
        <Route path="/acme/projects/:id/factory" element={<StudioRoute />} />
      </Routes>
    </MemoryRouter>
  </I18nProvider>
);
const inStudio = (identifier: string) => ({ state: "studio", issue: { id: identifier, identifier }, projectId: "p", workflowId: "atelier" });
const task = (identifier: string, over: object = {}) => ({ id: identifier, identifier, holder: null, working: false, ...over });

beforeEach(() => {
  Object.assign(at, { frame: "studio", task: { state: "none" }, studios: [{ workflow_id: "atelier" }], piped: true, search: "", strip: { tasks: null, isError: false } });
  for (const spy of [at.push, at.replace]) spy.mockClear();
});

describe("a task's address", () => {
  it("opens the task in its studio", () => {
    at.task = inStudio("ABC-1");
    render(ui("/acme/issues/ABC-1"));
    expect(screen.getByText("studio with ABC-1")).toBeTruthy();
  });

  it("keeps the studio while the next task is read", () => {
    at.task = inStudio("ABC-1");
    const view = render(ui("/acme/issues/ABC-1"));
    at.task = { state: "loading" };
    view.rerender(ui("/acme/issues/ABC-1"));
    expect(screen.getByText("studio with ABC-1")).toBeTruthy();
    at.task = inStudio("ABC-2");
    view.rerender(ui("/acme/issues/ABC-1"));
    expect(screen.getByText("studio with ABC-2")).toBeTruthy();
  });

  it("opens its page outside a studio, in the other frame, and when asked for", () => {
    const view = render(ui("/acme/issues/ABC-1"));
    expect(screen.getByText("task page")).toBeTruthy();
    at.task = inStudio("ABC-1");
    at.frame = "window";
    view.rerender(ui("/acme/issues/ABC-1"));
    expect(screen.getByText("task page")).toBeTruthy();
    at.frame = "studio";
    at.search = "page=task";
    view.rerender(ui("/acme/issues/ABC-1"));
    expect(screen.getByText("task page")).toBeTruthy();
  });
});

describe("a studio's address", () => {
  const open = (search: string) => {
    at.search = search;
    return render(ui("/acme/projects/p/factory"));
  };

  it("takes in hand the task that waits for the person", () => {
    at.strip = { tasks: [task("ABC-1", { working: true }), task("ABC-2", { holder: { you: true } })] };
    open("factory=atelier");
    expect(at.replace).toHaveBeenCalledExactlyOnceWith("/acme/issues/ABC-2");
  });

  it("offers a new task where nothing is open", () => {
    at.strip = { tasks: [] };
    open("factory=atelier");
    expect(at.replace).not.toHaveBeenCalled();
    expect(screen.getByText("New task")).toBeTruthy();
    fireEvent.click(screen.getByText("start:p:atelier:null"));
    expect(at.push).toHaveBeenCalledWith("/acme/issues/ABC-9");
  });

  it("begins a task by the starting point asked for, also from the map", () => {
    const view = open("factory=atelier&start=1");
    expect(screen.getByText("start:p:atelier:null")).toBeTruthy();
    at.search = "factory=atelier&studio=map&start=bug";
    view.rerender(ui("/acme/projects/p/factory"));
    expect(screen.getByText("start:p:atelier:bug")).toBeTruthy();
  });

  it("shows the map, and goes back to the task one came from", () => {
    open("factory=atelier&studio=map&hand=ABC-7");
    expect(screen.getByText(/^own map/)).toBeTruthy();
    fireEvent.click(screen.getByText("switch:map"));
    expect(at.push).toHaveBeenCalledWith("/acme/issues/ABC-7");
  });

  it("audits, edits and takes a task in hand from the map, without leaving the studio", () => {
    open("factory=atelier&studio=map&hand=ABC-7&step=build");
    fireEvent.click(screen.getByText("audit"));
    expect(at.push).toHaveBeenLastCalledWith("/acme/projects/p/factory?factory=atelier&start=audit");
    fireEvent.click(screen.getByText("task"));
    expect(at.push).toHaveBeenLastCalledWith("/acme/issues/ABC-3");
    fireEvent.click(screen.getByText("edit"));
    expect(at.push).toHaveBeenLastCalledWith("/acme/projects/p/factory?factory=atelier&studio=map&hand=ABC-7&edit=1");
  });

  it("leaves the editor of the map to the factory", () => {
    open("factory=atelier&studio=map&edit=1");
    expect(screen.getByText(/^factory/)).toBeTruthy();
  });

  it("stays the factory's for what is not a studio of the chain", () => {
    const view = open("factory=elsewhere");
    expect(screen.getByText("factory")).toBeTruthy();
    at.piped = false;
    at.studios = [];
    at.search = "factory=atelier&edit=1";
    view.rerender(ui("/acme/projects/p/factory"));
    expect(screen.getByText("factory")).toBeTruthy();
    expect(screen.queryByText("switch:map")).toBeNull();
  });
});
