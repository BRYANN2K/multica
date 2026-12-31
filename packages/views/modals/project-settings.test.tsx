import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithI18n } from "../test/i18n";
import { ProjectSettingsDialog } from "./project-settings";

const state = vi.hoisted(() => ({
  pathname: "/acme/factory",
  workbench: true,
  role: "owner",
  projects: [] as Record<string, unknown>[],
  detail: undefined as undefined | (() => Promise<unknown>),
}));
const mocks = vi.hoisted(() => ({ update: vi.fn(), push: vi.fn(), toastError: vi.fn() }));

vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: vi.fn() } }));
vi.mock("@multica/core/auth", () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: "u1" } }),
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({ projectDetail: (id: string) => `/acme/projects/${id}`, chatSession: (id: string) => `/acme/chat?session=${id}` }),
}));
vi.mock("@multica/core/feature-flags", () => ({ isProjectWorkbenchEnabled: () => state.workbench }));
vi.mock("@multica/core/projects", async () => {
  const { useMutation } = await import("@tanstack/react-query");
  return {
    useUpdateProject: () => useMutation({ mutationFn: mocks.update }),
    useSetProjectSubscription: () => useMutation({ mutationFn: vi.fn() }),
  };
});
vi.mock("@multica/core/projects/queries", () => ({
  projectDetailOptions: (_ws: string, id: string) => ({
    queryKey: ["detail", id],
    queryFn: () => (state.detail ? state.detail() : new Promise(() => {})),
  }),
  projectListOptions: () => ({ queryKey: ["list"], queryFn: async () => state.projects }),
  projectSubscriptionOptions: (_ws: string, id: string) => ({ queryKey: ["sub", id], queryFn: async () => false }),
}));
vi.mock("@multica/core/workspace/queries", () => ({
  memberListOptions: () => ({ queryKey: ["members"], queryFn: async () => [{ user_id: "u1", role: state.role }] }),
  workspaceListOptions: () => ({ queryKey: ["workspaces"], queryFn: async () => [{ id: "ws" }] }),
}));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: () => "Ada" }) }));
vi.mock("../navigation", () => ({
  useNavigation: () => ({ pathname: state.pathname, push: mocks.push }),
}));
vi.mock("../common/use-dialog-return-focus", () => ({ useDialogReturnFocus: () => undefined }));

// Each section has its own tests: here, only what the dialog hands them.
vi.mock("../projects/components/project-identity", () => ({
  ProjectIdentity: ({ onUpdate }: { onUpdate: (data: unknown) => void }) => (
    <button type="button" onClick={() => onUpdate({ title: "Renamed" })}>
      rename
    </button>
  ),
}));
vi.mock("../projects/components/project-properties", () => ({
  ProjectPropertiesPanel: ({ readOnly, guestNote }: { readOnly: boolean; guestNote: boolean }) => (
    <p>
      properties {readOnly ? "locked" : "open"}
      {readOnly && guestNote ? " for a guest" : ""}
    </p>
  ),
}));
vi.mock("../projects/components/project-resources-section", () => ({
  ProjectResourcesSection: ({ readOnly }: { readOnly: boolean }) => <p>resources {readOnly ? "locked" : "open"}</p>,
}));
vi.mock("../projects/components/project-context", () => ({
  useContextDraft: () => store,
  ProjectContext: ({ readOnly }: { readOnly: boolean }) => <p>context {readOnly ? "locked" : "open"}</p>,
}));
vi.mock("../projects/components/project-archive", () => ({
  ArchivedProjectNotice: ({ readOnly }: { readOnly: boolean }) => (
    <p>archived notice {readOnly ? "locked" : "with restore"}</p>
  ),
  useArchiveProjects: () => ({ requestArchive: vi.fn(), dialog: null }),
  useOfferArchiveOnComplete: () => vi.fn(),
}));
vi.mock("../projects/components/project-activity", () => ({ ProjectActivityFeed: () => null }));
vi.mock("../projects/components/project-row-actions", () => ({ ProjectMenu: () => null }));
vi.mock("../projects/components/project-icon", () => ({ ProjectIcon: () => null }));
vi.mock("../workflows/project-workflow-sheet", () => ({ ProjectWorkflowSheet: () => null }));
vi.mock("../projects/components/project-workbench-lead-picker", () => ({
  ProjectLeadChooser: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <button type="button" onClick={() => onSelect("a1")}>
      pick Ada
    </button>
  ),
}));

const store = vi.hoisted(() => {
  const value = { status: "idle" };
  return { draft: { getState: () => value, getInitialState: () => value, subscribe: () => () => {} } };
});

const project = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  title: "Shop",
  archived_at: null,
  lead_agent_id: null,
  chat_session_id: null,
  chat_session_owner_id: null,
  ...over,
});

function open(onClose = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = () => (
    <QueryClientProvider client={client}>
      <ProjectSettingsDialog open onClose={onClose} onOpenChangeComplete={() => {}} data={{ project_id: "p1" }} />
    </QueryClientProvider>
  );
  const view = renderWithI18n(ui());
  return { client, onClose, redraw: () => view.rerender(ui()) };
}

describe("ProjectSettingsDialog", () => {
  beforeEach(() => {
    state.pathname = "/acme/factory";
    state.workbench = true;
    state.role = "owner";
    state.projects = [project()];
    state.detail = undefined;
    mocks.update.mockReset().mockResolvedValue({});
    mocks.push.mockClear();
    mocks.toastError.mockClear();
  });

  it("draws from the project list while the project itself is still loading", async () => {
    open();
    expect(await screen.findByText("context open")).toBeTruthy();
    expect(screen.getByText("resources open")).toBeTruthy();
    expect(screen.getByText("properties open")).toBeTruthy();
  });

  it("says the change is being saved, then saved", async () => {
    let finish!: () => void;
    mocks.update.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "rename" }));
    expect(screen.getByTestId("project-save-state").textContent).toBe("Saving...");
    await act(async () => finish());
    await waitFor(() => expect(screen.getByTestId("project-save-state").textContent).toBe("Saved"));
  });

  it("offers to try a failed save again", async () => {
    mocks.update.mockRejectedValueOnce(new Error("no"));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "rename" }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(screen.getByTestId("project-save-state").textContent).toBe("Not saved");
    const { action } = mocks.toastError.mock.calls[0]![1] as { action: { label: string; onClick: () => void } };
    expect(action.label).toBe("Try again");
    await act(async () => action.onClick());
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(mocks.update.mock.calls[1]![0]).toEqual({ id: "p1", title: "Renamed" });
  });

  it("is read only for a guest, with no archive button", async () => {
    state.role = "guest";
    open();
    expect(await screen.findByText("properties locked for a guest")).toBeTruthy();
    expect(screen.getByText("context locked")).toBeTruthy();
    expect(screen.getByText("resources locked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "rename" })).toBeNull();
    expect(screen.queryByRole("button", { name: /archive/i })).toBeNull();
    // Nothing to save, so nothing says it saves.
    expect(screen.queryByTestId("project-save-state")).toBeNull();
  });

  it("is read only once archived, restored from the notice alone", async () => {
    state.projects = [project({ archived_at: "2026-01-01T00:00:00Z" })];
    open();
    expect(await screen.findByText("archived notice with restore")).toBeTruthy();
    expect(screen.getByText("context locked")).toBeTruthy();
    expect(screen.getByText("resources locked")).toBeTruthy();
    expect(screen.getByText("properties locked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "rename" })).toBeNull();
    expect(screen.queryByRole("button", { name: /archive|restore/i })).toBeNull();
    // Nothing to save, so nothing says it saves.
    expect(screen.queryByTestId("project-save-state")).toBeNull();
  });

  it("opens the project discussion where it can be read", async () => {
    state.projects = [project({ lead_agent_id: "a1", chat_session_id: "c1", chat_session_owner_id: "u1" })];
    const user = userEvent.setup();
    const { onClose } = open();
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(onClose).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith("/acme/chat?session=c1");
  });

  it("chooses the agent here, starts the discussion and opens it in Chat", async () => {
    state.projects = [project()];
    mocks.update.mockResolvedValue(project({ lead_agent_id: "a1", chat_session_id: "c9" }));
    const user = userEvent.setup();
    const { onClose } = open();
    await user.click(await screen.findByRole("button", { name: "Choose an agent" }));
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "pick Ada" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/acme/chat?session=c9"));
    expect(mocks.update.mock.calls[0]![0]).toEqual({ id: "p1", lead_agent_id: "a1", trigger_lead_kickoff: true });
    expect(onClose).toHaveBeenCalled();
  });

  it.each([
    ["the workbench is off", { workbench: false }, {}],
    ["the reader is a guest", { role: "guest" }, {}],
    ["it belongs to somebody else", {}, { chat_session_owner_id: "u2" }],
    ["an archived project never started one", {}, { archived_at: "2026-01-01T00:00:00Z" }],
  ])("has no discussion line when %s", async (_why, setting, over) => {
    Object.assign(state, setting);
    state.projects = [project(over)];
    open();
    await screen.findByText(/^properties/);
    // The workspace list decides the line: let it arrive.
    await act(async () => {});
    expect(screen.queryByText("Project discussion")).toBeNull();
  });

  it("closes when the project leaves the list", async () => {
    const { client, onClose } = open();
    await screen.findByText("context open");
    act(() => {
      client.setQueryData(["list"], []);
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("closes when a link leads elsewhere", async () => {
    const { onClose, redraw } = open();
    await screen.findByText("context open");
    state.pathname = "/acme/issues/EX-1";
    redraw();
    expect(onClose).toHaveBeenCalled();
  });
});
