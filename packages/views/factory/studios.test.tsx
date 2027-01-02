// @vitest-environment jsdom
/** A project's factory page opens the studios of its pipeline. */

import { cleanup, fireEvent, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useModalStore } from "@multica/core/modals";
import { projectListOptions } from "@multica/core/projects/queries";
import { memberListOptions } from "@multica/core/workspace/queries";
import { renderWithI18n } from "../test/i18n";
import { FactoryPage } from "./factory-page";

const { address } = vi.hoisted(() => ({
  address: { params: new URLSearchParams(), go: vi.fn(), swap: vi.fn() },
}));

vi.mock("./url", () => ({ useFactoryUrl: () => address }));
vi.mock("./use-view-surface", () => {
  const state = { viewMode: "board", setViewMode: vi.fn() };
  const store = { getState: () => state, subscribe: () => () => {}, getInitialState: () => state };
  return { useViewSurface: () => ({ store, baseline: undefined, setActive: vi.fn() }) };
});
vi.mock("./factory-header", () => ({
  FactoryHeader: ({ factory, onNewTask, newTaskDisabled, audit, onAudit }: {
    factory?: { name: string };
    onNewTask?: () => void;
    newTaskDisabled: boolean;
    audit?: { name: string };
    onAudit?: () => void;
  }) => (
    <>
      <button type="button" disabled={newTaskDisabled} onClick={onNewTask}>
        {factory?.name}
      </button>
      {audit && onAudit && <a href="#audit" onClick={onAudit}>{audit.name}</a>}
    </>
  ),
}));
vi.mock("../dossier", async (original) => ({
  ...(await original<typeof import("../dossier")>()),
  StudioStart: ({ workflowId, projectId, startKey }: { workflowId: string; projectId?: string; startKey: string | null }) => (
    <p>{`start ${workflowId} ${projectId} ${startKey}`}</p>
  ),
}));
vi.mock("../navigation", () => ({ useNavigation: () => ({ push: vi.fn() }) }));
vi.mock("./map-screen", () => ({ MapScreen: () => null }));
vi.mock("./view-tools", () => ({ ViewTools: () => null }));
vi.mock("./link-project", () => ({ LinkProject: () => null }));
vi.mock("./create-factory", () => ({ CreateFactory: () => null }));
vi.mock("./factory-editor", () => ({ FactoryEditor: () => null }));
vi.mock("./factory-list", () => ({ FactoryList: () => null }));
vi.mock("./measures-page", () => ({ MeasuresPage: () => null }));
vi.mock("../issues/surface/issue-surface", () => ({ IssueSurface: () => null }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/permissions", () => ({ useCurrentMember: () => ({ role: "owner" }) }));
vi.mock("@multica/core/paths", () => ({ useWorkspacePaths: () => ({ issues: () => "/acme/issues" }) }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "user-1" } }) }));
vi.mock("../chat/use-start-chat-with-draft", () => ({ useStartChatWithDraft: () => null }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const workflow = (id: string, name: string, children: string[] = [], points: object[] = []) => ({
  id, workspace_id: "ws-1", name, description: "", is_default: id === "default", owner_id: null,
  project_ids: [], created_at: "", updated_at: "1",
  ...(points.length > 0 ? { starting_points: points } : {}),
  steps: children.map((child, i) => ({
    status_key: `step-${i}`, handler: { type: "none" }, instructions: "", child_workflow_id: child,
  })),
});
const workflows = [
  workflow("default", "Default"),
  workflow("own", "Own factory"),
  workflow("studio", "A studio"),
  { ...workflow("drafted", "Entwurf"), owner_id: "user-1", draft: { name: "Entwurf", description: "", steps: [], updated_at: "2", updated_by: "user-2" } },
  { ...workflow("theirs", "Чужой"), owner_id: "user-2", draft: { name: "Чужой", description: "", steps: [], updated_at: "2", updated_by: "user-2" } },
  workflow("asks", "その他", [], [{ key: "q1", name: "質問" }, { key: "q2", name: "点検", audit: {} }]),
  workflow("pipeline", "The pipeline", ["studio", "asks", "drafted", "theirs"]),
];

function render(factory: string, pipeline: string | null, more: Record<string, string> = {}) {
  address.params = new URLSearchParams({ factory, ...more });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(issueWorkflowListOptions("ws-1").queryKey, { workflows } as never);
  qc.setQueryData(projectListOptions("ws-1").queryKey, { projects: [
    { id: "p-1", title: "Project", workflow_id: "own", pipeline_workflow_id: pipeline },
  ] } as never);
  qc.setQueryData(memberListOptions("ws-1").queryKey, [] as never);
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <FactoryPage projectId="p-1" />
    </QueryClientProvider>,
  );
}

const newTaskData = () => {
  fireEvent.click(screen.getByRole("button"));
  return useModalStore.getState().data;
};

afterEach(() => {
  cleanup();
  address.swap.mockClear();
  address.go.mockClear();
  useModalStore.getState().close();
});

describe("a project's studios", () => {
  it("stays on a studio the address names, and sends new tasks to it", () => {
    render("studio", "pipeline");
    expect(screen.getByRole("button").textContent).toBe("A studio");
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false);
    expect(address.swap).not.toHaveBeenCalled();
    expect(newTaskData()).toMatchObject({ project_id: "p-1", workflow_id: "studio" });
  });

  it("swaps a factory that is not a studio for the project's own", () => {
    render("pipeline", "pipeline");
    expect(screen.getByRole("button").textContent).toBe("Own factory");
    expect(address.swap).toHaveBeenCalledWith({ factory: "own" });
  });

  it("changes nothing without a pipeline", () => {
    render("studio", null);
    expect(screen.getByRole("button").textContent).toBe("Own factory");
    expect(address.swap).toHaveBeenCalledWith({ factory: "own" });
    expect(newTaskData()).toMatchObject({ project_id: "p-1", workflow_id: "own" });
  });

  it("asks a studio with starting points how the task begins, in the place of the map", () => {
    render("asks", "pipeline");
    fireEvent.click(screen.getByRole("button"));
    expect(useModalStore.getState().modal).toBeNull();
    expect(address.go).toHaveBeenLastCalledWith(expect.objectContaining({ factory: "asks", start: "1" }), undefined);
    fireEvent.click(screen.getByRole("link", { name: "点検" }));
    expect(address.go).toHaveBeenLastCalledWith(expect.objectContaining({ start: "q2" }), undefined);
    cleanup();
    render("asks", "pipeline", { start: "q2" });
    expect(screen.getByText("start asks p-1 q2")).toBeTruthy();
    cleanup();
    render("asks", "pipeline", { start: "1" });
    expect(screen.getByText("start asks p-1 null")).toBeTruthy();
  });

  it("says that a draft waits to be published, and leads to it", () => {
    render("drafted", "pipeline");
    fireEvent.click(screen.getByRole("button", { name: "Review the changes" }));
    expect(address.go.mock.calls[0]?.[0]).toMatchObject({ edit: "1" });
    // Nothing waits, or nothing this person may publish.
    for (const id of ["studio", "theirs"]) {
      cleanup();
      render(id, "pipeline");
      expect(screen.queryByText(/wait to be published/)).toBeNull();
    }
  });

  it("offers no audit and no start screen where the studio has none", () => {
    render("studio", "pipeline", { start: "1" });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/^start /)).toBeNull();
  });
});
