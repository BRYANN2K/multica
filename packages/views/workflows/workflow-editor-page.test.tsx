// @vitest-environment jsdom

import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildIssueStatusCatalog } from "@multica/core/issue-statuses";
import { issueWorkflowKeys } from "@multica/core/issue-workflows";
import { agentListOptions, memberListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { useFactoryUiStore } from "@multica/core/factory-ui";
import { projectListOptions } from "@multica/core/projects/queries";
import { renderWithI18n } from "../test/i18n";
import type { IssueWorkflow } from "@multica/core/types";
import { WorkflowEditorPage } from "./workflow-editor-page";

const { createWorkflow, deleteWorkflow, presence, toast, statusEntries, savedWorkflows, previewWorkflowBrief } = vi.hoisted(() => ({
  createWorkflow: vi.fn(),
  deleteWorkflow: vi.fn(),
  presence: { current: "present" as "present" | "checking" | "gone" | "unverified" },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  statusEntries: { current: [] as unknown[] },
  savedWorkflows: { current: [] as unknown[] },
  previewWorkflowBrief: vi.fn(),
}));

vi.mock("@multica/core/api", () => ({
  api: { previewWorkflowBrief, request: async () => ({ workflow_id: "wf-1", steps: [] }), listIssues: async () => ({ issues: [], total: 0 }) },
  ApiError: class extends Error {},
  clientErrorMessage: () => null,
  parseWithFallback: (value: unknown) => value,
}));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "user-1" } }) }));
vi.mock("../chat/use-start-chat-with-draft", () => ({ useStartChatWithDraft: () => null }));
vi.mock("../navigation", () => ({ AppLink: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "ws-1", name: "Acme" }),
  useWorkspacePaths: () => ({ agentDetail: () => "/", memberDetail: () => "/", squadDetail: () => "/", issueDetail: () => "/" }),
}));
vi.mock("@multica/core/issue-statuses/hooks", () => ({
  useIssueStatuses: () => buildIssueStatusCatalog(statusEntries.current as never),
}));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: () => "Builder" }) }));
vi.mock("@multica/core/issue-workflows", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/issue-workflows")>()),
  useIssueWorkflows: () => ({ workflows: savedWorkflows.current, isLoaded: true }),
  useIssueWorkflowPresence: () => presence.current,
  useCreateIssueWorkflow: () => ({ mutateAsync: createWorkflow, isPending: false }),
  useUpdateIssueWorkflow: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteIssueWorkflow: () => ({ mutateAsync: deleteWorkflow, isPending: false }),
}));
vi.mock("../common/actor-avatar", () => ({
  ActorAvatar: ({ actorId }: { actorId: string }) => <span data-testid={`avatar-${actorId}`} />,
}));

function renderEditor(props: { template?: "content"; canCreateStatus?: boolean; seed?: IssueWorkflow; workflowId?: string; onBack?: () => void; onGone?: () => void } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(projectListOptions("ws-1").queryKey, [] as never);
  qc.setQueryData(agentListOptions("ws-1").queryKey, [{ id: "agent-1", name: "Builder", archived_at: null }] as never);
  qc.setQueryData(memberListOptions("ws-1").queryKey, [] as never);
  qc.setQueryData(squadListOptions("ws-1").queryKey, [] as never);
  const page = () => (
    <QueryClientProvider client={qc}>
      <WorkflowEditorPage workflowId={props.workflowId ?? null} seed={props.seed ?? null} canEdit onBack={props.onBack ?? vi.fn()} onGone={props.onGone ?? vi.fn()} onOpen={vi.fn()} template={props.template} canCreateStatus={props.canCreateStatus} />
    </QueryClientProvider>
  );
  const result = renderWithI18n(page());
  return { ...result, qc, refresh: () => result.rerender(page()) };
}

afterEach(() => {
  cleanup();
  useFactoryUiStore.setState({ drafts: {} });
  createWorkflow.mockReset();
  deleteWorkflow.mockReset();
  for (const show of Object.values(toast)) show.mockReset();
  presence.current = "present";
  previewWorkflowBrief.mockReset();
  statusEntries.current = [];
  savedWorkflows.current = [];
});

const step = (status_key: string) => ({ status_key, handler: { type: "none" as const }, instructions: "" });
const workflow = (rest: Partial<IssueWorkflow> = {}): IssueWorkflow => ({
  id: "wf-1", workspace_id: "ws-1", name: "Delivery", description: "", is_default: false, owner_id: null,
  project_ids: [], created_at: "", updated_at: "1", steps: [step("todo"), step("done"), step("cancelled")],
  ...rest,
});

const createButton = () => screen.getByRole("button", { name: "Create the factory" });
const openSettings = () => {
  if (!screen.queryByRole("textbox", { name: "Factory name" })) fireEvent.click(screen.getByRole("button", { name: "Factory" }));
};
/** A step on the map; its button name starts with the step's name. */
const openStep = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name},`) }));
const describeFactory = (value: string) => {
  openSettings();
  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value } });
};
const nameFactory = (value: string) => {
  openSettings();
  fireEvent.change(screen.getByRole("textbox", { name: "Factory name" }), { target: { value } });
};

async function addNewStatus(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Add a step" }));
  const input = await screen.findByRole("textbox", { name: "Step name" });
  fireEvent.change(input, { target: { value: name } });
  fireEvent.submit(input.closest("form")!);
  await screen.findByRole("heading", { name });
}

async function handToBuilder() {
  fireEvent.click(screen.getByRole("button", { name: "Choose who to hand to" }));
  // Step cards name a saved agent step "Builder" too; the picker row is last.
  fireEvent.click((await screen.findAllByText("Builder")).at(-1)!);
}

describe("WorkflowEditorPage", () => {
  it("edits a new status step's handoff before the save (MUL-8118)", async () => {
    createWorkflow.mockResolvedValue({ id: "wf-1", steps: [] });
    renderEditor();
    await addNewStatus("Deploy");
    await handToBuilder();
    nameFactory("Release");
    fireEvent.click(createButton());

    await waitFor(() => expect(createWorkflow).toHaveBeenCalled());
    const steps = createWorkflow.mock.calls[0]![0].steps as unknown[];
    expect(steps).toContainEqual(
      expect.objectContaining({
        new_status: { name: "Deploy", category: "started" },
        handler: { type: "agent", id: "agent-1" },
        instructions: "",
        // A new agent step routes by its instructions.
        route_by_instructions: true,
      }),
    );
  });

  it("resolves a default next over the unsaved steps, as the save will", async () => {
    renderEditor();
    await addNewStatus("QA");
    await addNewStatus("Deploy");
    openStep("QA");
    await handToBuilder();
    await userEvent.click(screen.getByRole("combobox", { name: "Next step" }));
    await userEvent.click(await screen.findByRole("option", { name: "Set routes" }));

    // QA's agent goes to Deploy next, not to Done.
    expect((await screen.findByRole("combobox", { name: "When done, move to" })).textContent).toContain("Next column (Deploy)");
    // The explicit choices list only statuses that exist before the save.
    fireEvent.click(screen.getByRole("combobox", { name: "When done, move to" }));
    expect(screen.queryByRole("option", { name: "Deploy" })).toBeNull();
  });

  // The agent's brief never routes finished work into a closed column, so
  // the editor's default must not either (MUL-9913).
  it("skips a custom closed column when showing the default next", async () => {
    statusEntries.current = [{ key: "wont_fix", name: "Won't Fix", category: "closed", description: "", color: "", icon: "", position: 0 }];
    renderEditor({
      seed: workflow({
        steps: [
          step("todo"),
          { status_key: "in_review", handler: { type: "agent", id: "agent-1" }, instructions: "" },
          step("wont_fix"),
          step("done"),
          step("cancelled"),
        ],
      }),
    });
    openStep("In Review");
    expect(screen.getByRole("combobox", { name: "When done, move to" }).textContent).toContain("Next column (Done)");
  });
});

describe("WorkflowEditorPage step references (MUL-11131)", () => {
  it("marks a reference to a step the draft removes", async () => {
    renderEditor({
      seed: workflow({
        steps: [
          step("todo"),
          step("in_progress"),
          {
            status_key: "in_review", handler: { type: "agent", id: "agent-1" }, route_by_instructions: true,
            instructions: "Send blocking issues back to {{status:in_progress}}.",
          },
          step("done"),
          step("cancelled"),
        ],
      }),
    });
    openStep("In Progress");
    fireEvent.click(screen.getByRole("button", { name: "Delete the step" }));
    openStep("In Review");

    await waitFor(() =>
      expect(document.querySelector('[data-step-ref="in_progress"]')?.hasAttribute("data-missing")).toBe(true),
    );
    // The server refuses the reference, so saving waits for the fix.
    expect(screen.getByRole("alert").textContent).toMatch(/In Review mentions a step that is no longer here/);
    expect(createButton().hasAttribute("disabled")).toBe(true);
  });

  it("keeps set routes in the draft while the step routes by its instructions", async () => {
    renderEditor({
      seed: workflow({
        steps: [
          step("todo"),
          step("in_progress"),
          { status_key: "in_review", handler: { type: "agent", id: "agent-1" }, instructions: "", next_status_key: "todo", back_status_key: "in_progress" },
          step("done"),
          step("cancelled"),
        ],
      }),
    });
    openStep("In Review");
    const routing = () => screen.getByRole("combobox", { name: "Next step" });
    await userEvent.click(routing());
    await userEvent.click(await screen.findByRole("option", { name: "By instructions" }));
    expect(await screen.findByText(/The agent decides where the issue goes/)).toBeTruthy();
    await userEvent.click(routing());
    await userEvent.click(await screen.findByRole("option", { name: "Set routes" }));

    expect((await screen.findByRole("combobox", { name: "When done, move to" })).textContent).toContain("Todo");
    expect(screen.getByRole("combobox", { name: "If rejected, send back to" }).textContent).toContain("In Progress");
  });
});

// The preview shows what the save would run, so it renders the same draft.
describe("WorkflowEditorPage brief preview (MUL-11131)", () => {
  const saved = workflow({
    steps: [
      step("todo"),
      { status_key: "in_review", handler: { type: "agent", id: "agent-1" }, instructions: "", next_status_key: "in_progress" },
      step("in_progress"),
      step("done"),
      step("cancelled"),
    ],
  });

  it("previews the draft the save writes, without a removed step", async () => {
    savedWorkflows.current = [saved];
    previewWorkflowBrief.mockResolvedValue("brief");
    renderEditor({ workflowId: "wf-1" });
    openStep("In Progress");
    fireEvent.click(screen.getByRole("button", { name: "Delete the step" }));
    openStep("In Review");
    fireEvent.click(screen.getByRole("button", { name: "Preview the agent’s brief" }));

    await waitFor(() => expect(previewWorkflowBrief).toHaveBeenCalled());
    const body = previewWorkflowBrief.mock.calls[0]![1];
    expect(body.status_key).toBe("in_review");
    // The save drops a next status the draft no longer lists; so does the preview.
    expect(body.next_status_key).toBeUndefined();
    expect(body.steps.map((s: { status_key: string }) => s.status_key)).toEqual(["todo", "in_review", "done", "cancelled"]);
  });

  it("previews a new column's handoff once the catalog has its status", async () => {
    savedWorkflows.current = [saved];
    previewWorkflowBrief.mockResolvedValue("brief");
    renderEditor({ workflowId: "wf-1" });
    await addNewStatus("Deploy");
    await handToBuilder();

    // Someone adds the status to the library before this draft is saved.
    statusEntries.current = [{ key: "deploy", name: "Deploy", category: "started", description: "", color: "", icon: "", position: 0 }];
    describeFactory("Ships");
    openStep("Deploy");
    fireEvent.click(await screen.findByRole("button", { name: "Preview the agent’s brief" }));

    await waitFor(() => expect(previewWorkflowBrief).toHaveBeenCalled());
    const body = previewWorkflowBrief.mock.calls[0]![1];
    expect(body).toMatchObject({ status_key: "deploy", handler: { type: "agent", id: "agent-1" } });
    expect(body.steps.find((s: { status_key: string }) => s.status_key === "deploy")).toMatchObject({
      handler: { type: "agent", id: "agent-1" },
    });
  });

  it("asks for a save before previewing a draft that creates a status", async () => {
    savedWorkflows.current = [saved];
    renderEditor({ workflowId: "wf-1" });
    await addNewStatus("Deploy");
    openStep("In Review");
    expect(screen.queryByRole("button", { name: "Preview the agent’s brief" })).toBeNull();
    expect(screen.getByText(/Save first to preview the agent’s brief/)).toBeTruthy();
  });
});

// Statuses are shared by every board, so only admins add them (MUL-8120).
describe("WorkflowEditorPage status creation", () => {
  it("blocks saving a template that needs new statuses for a member", () => {
    renderEditor({ template: "content", canCreateStatus: false });
    expect(screen.getByRole("alert").textContent).toMatch(/Only a workspace admin can create these steps/);
    expect(createButton().hasAttribute("disabled")).toBe(true);
  });

  it("lets an admin save the same template", () => {
    renderEditor({ template: "content", canCreateStatus: true });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(createButton().hasAttribute("disabled")).toBe(false);
  });
});

// The catalog refetches whenever anyone adds or archives a status.
describe("WorkflowEditorPage when the status catalog changes", () => {
  const status = (key: string, name: string) => ({ key, name, category: "started", description: "", color: "", icon: "", position: 0 });

  it("keeps an unsaved new workflow", async () => {
    renderEditor();
    nameFactory("Release");
    await addNewStatus("Deploy");

    statusEntries.current = [status("triage", "Triage")];
    describeFactory("Ships weekly");

    expect((screen.getByRole("textbox", { name: "Factory name" }) as HTMLInputElement).value).toBe("Release");
    expect((screen.getByRole("textbox", { name: "Description" }) as HTMLTextAreaElement).value).toBe("Ships weekly");
    expect(screen.getByRole("button", { name: /^Deploy,/ })).toBeTruthy();
  });

  it("uses a status an admin adds for a template without dropping the member's edits", async () => {
    createWorkflow.mockResolvedValue({ id: "wf-1", steps: [] });
    renderEditor({ template: "content", canCreateStatus: false });
    nameFactory("Blog");
    expect(screen.getByRole("alert")).toBeTruthy();

    statusEntries.current = [status("drafting", "Drafting"), status("editing", "Editing"), status("scheduled", "Scheduled")];
    describeFactory("Posts");

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect((screen.getByRole("textbox", { name: "Factory name" }) as HTMLInputElement).value).toBe("Blog");
    fireEvent.click(createButton());
    await waitFor(() => expect(createWorkflow).toHaveBeenCalled());
    const steps = createWorkflow.mock.calls[0]![0].steps as { status_key?: string }[];
    expect(steps.map((s) => s.status_key)).toEqual(expect.arrayContaining(["drafting", "editing", "scheduled"]));
  });
});

describe("WorkflowEditorPage for a workflow that is gone (MUL-12296)", () => {
  it("returns to the list and says why once the server confirms it", () => {
    presence.current = "gone";
    const onGone = vi.fn();
    renderEditor({ workflowId: "wf-gone", onGone });

    expect(onGone).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith("This workflow no longer exists.", expect.anything());
  });

  it("stays put while it is still checking", () => {
    presence.current = "checking";
    const onGone = vi.fn();
    renderEditor({ workflowId: "wf-new", onGone });

    expect(onGone).not.toHaveBeenCalled();
    expect(screen.queryByText("This workflow no longer exists.")).toBeNull();
  });

  it("says it could not load and offers the list when the server cannot be asked", () => {
    presence.current = "unverified";
    const onGone = vi.fn();
    const { qc } = renderEditor({ workflowId: "wf-gone", onGone });
    const invalidate = vi.spyOn(qc, "invalidateQueries");

    expect(screen.getByText("Could not load this workflow.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onGone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "All workflows" }));
    expect(onGone).toHaveBeenCalledTimes(1);
    // The list behind the editor may never have loaded.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: issueWorkflowKeys.list("ws-1") });
  });

  it("leaves the page for good after deleting its workflow", async () => {
    deleteWorkflow.mockResolvedValue(undefined);
    savedWorkflows.current = [
      { id: "wf-1", workspace_id: "ws-1", name: "Release", description: "", is_default: false, owner_id: null, project_ids: [], created_at: "", updated_at: "", steps: [] },
    ];
    const onBack = vi.fn();
    const onGone = vi.fn();
    renderEditor({ workflowId: "wf-1", onBack, onGone });

    await deleteFromSettings();
    await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
    expect(deleteWorkflow).toHaveBeenCalledWith("wf-1");
    expect(onBack).not.toHaveBeenCalled();
  });

  // Desktop mounts only the active tab: by the time the delete lands, leaving
  // would replace the address of whichever tab the user switched to.
  it("does not navigate when the user left before the delete finished", async () => {
    let finish!: () => void;
    deleteWorkflow.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    savedWorkflows.current = [
      { id: "wf-1", workspace_id: "ws-1", name: "Release", description: "", is_default: false, owner_id: null, project_ids: [], created_at: "", updated_at: "", steps: [] },
    ];
    const onGone = vi.fn();
    const { unmount } = renderEditor({ workflowId: "wf-1", onGone });

    await deleteFromSettings();
    unmount();
    finish();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(onGone).not.toHaveBeenCalled();
  });

  // The delete can commit and still report failure: its response is lost, or
  // someone else's delete got there first.
  it.each(["before", "after"])("leaves once when the workflow is confirmed gone %s its delete fails", async (order) => {
    let fail!: (error: Error) => void;
    deleteWorkflow.mockReturnValue(new Promise<void>((_, reject) => (fail = reject)));
    savedWorkflows.current = [
      { id: "wf-1", workspace_id: "ws-1", name: "Release", description: "", is_default: false, owner_id: null, project_ids: [], created_at: "", updated_at: "", steps: [] },
    ];
    const onGone = vi.fn();
    const { refresh } = renderEditor({ workflowId: "wf-1", onGone });
    await deleteFromSettings();

    const confirmGone = () => {
      presence.current = "gone";
      refresh();
    };
    if (order === "before") {
      confirmGone();
      expect(onGone).not.toHaveBeenCalled();
    }
    fail(new Error("network"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    if (order === "after") {
      expect(onGone).not.toHaveBeenCalled();
      confirmGone();
    }
    await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
    refresh();
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledTimes(1);
  });
});

async function deleteFromSettings() {
  openSettings();
  await userEvent.click(screen.getByRole("button", { name: "Delete this factory" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete this factory" }));
}
