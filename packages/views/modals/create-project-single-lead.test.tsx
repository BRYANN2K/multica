import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useProjectDraftStore } from "@multica/core/projects";
import { agentListOptions, memberListOptions } from "@multica/core/workspace/queries";
import { runtimeListOptions } from "@multica/core/runtimes";
import { issueWorkflowKeys } from "@multica/core/issue-workflows";
import { renderWithI18n } from "../test/i18n";
import { NavigationProvider, type NavigationAdapter } from "../navigation";
import { CreateProjectModal } from "./create-project";

const look = vi.hoisted(() => ({ window: true }));
const mocks = vi.hoisted(() => ({ createProject: vi.fn().mockResolvedValue({ id: "p-new" }) }));

vi.mock("./use-window-look", () => ({ useWindowLook: () => look.window }));
vi.mock("@multica/core/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/api")>()),
  api: {},
}));
vi.mock("@multica/core/auth", () => {
  const state = { user: { id: "user-1" } };
  return {
    useAuthStore: Object.assign((pick: (s: typeof state) => unknown) => pick(state), { getState: () => state }),
  };
});
vi.mock("@multica/core/projects/mutations", () => ({
  useCreateProject: () => ({ mutateAsync: mocks.createProject }),
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "ws-1", name: "Test", slug: "test", repos: [], feature_flags: { multica_v1: true } }),
  useWorkspacePaths: () => ({
    projectDetail: (id: string) => `/test/projects/${id}`,
    newAgent: () => "/test/agents/new",
    projects: () => "/test/projects",
  }),
}));
vi.mock("@multica/core/workspace/hooks", () => ({
  useActorName: () => ({ getActorName: (_type: string, id: string) => (id === "agent-1" ? "Alpha Lead" : "User Two") }),
}));
vi.mock("../editor", () => ({
  ContentEditor: React.forwardRef(function ContentEditor(_props: object, ref: React.Ref<{ getMarkdown: () => string }>) {
    React.useImperativeHandle(ref, () => ({ getMarkdown: () => "" }));
    return null;
  }),
  TitleEditor: () => null,
}));
vi.mock("../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("../projects/components/project-lead-picker", () => ({
  LeadPicker: ({ onSelect }: { onSelect: (lead: { type: "agent" | "member"; id: string }) => void }) => (
    <>
      <button type="button" onClick={() => onSelect({ type: "agent", id: "agent-1" })}>
        Lead: agent
      </button>
      <button type="button" onClick={() => onSelect({ type: "member", id: "user-2" })}>
        Lead: person
      </button>
    </>
  ),
}));
vi.mock("@multica/ui/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const AGENT = {
  id: "agent-1",
  workspace_id: "ws-1",
  runtime_id: "rt-1",
  name: "Alpha Lead",
  description: "",
  avatar_url: null,
  visibility: "workspace",
  permission_mode: "public_to",
  invocation_targets: [{ target_type: "workspace", target_id: null }],
  owner_id: "user-1",
  archived_at: null,
};

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(memberListOptions("ws-1").queryKey, [
    { id: "m1", user_id: "user-1", name: "User One", role: "admin" },
    { id: "m2", user_id: "user-2", name: "User Two", role: "member" },
  ] as never);
  qc.setQueryData(agentListOptions("ws-1").queryKey, [AGENT] as never);
  qc.setQueryData(runtimeListOptions("ws-1").queryKey, [{ id: "rt-1", status: "online", provider: "claude" }] as never);
  qc.setQueryData(issueWorkflowKeys.list("ws-1"), { workflows: [] });
  const nav: NavigationAdapter = {
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    pathname: "/test/projects",
    searchParams: new URLSearchParams(),
    hash: "",
    getShareableUrl: (path) => path,
  };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <NavigationProvider value={nav}>
        <CreateProjectModal onClose={vi.fn()} />
      </NavigationProvider>
    </QueryClientProvider>,
  );
}

const submit = () => screen.getByTestId("create-project-submit");
const sent = () => mocks.createProject.mock.calls[0]![0];

describe("New project: one lead", () => {
  beforeEach(() => {
    look.window = true;
    mocks.createProject.mockClear();
    useProjectDraftStore.getState().clearDraft();
    useProjectDraftStore.getState().setDraft({ title: "First project" });
  });

  it("gives an agent lead the project discussion", async () => {
    const user = userEvent.setup();
    open();
    expect(screen.queryByTestId("create-project-lead-agent-section")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Lead: agent" }));
    expect(screen.getByText(/Alpha Lead also holds/)).toBeTruthy();
    await user.click(submit());
    expect(sent()).toMatchObject({
      lead_type: "agent",
      lead_id: "agent-1",
      lead_agent_id: "agent-1",
      trigger_lead_kickoff: true,
    });
  });

  it("sends no discussion agent for a person lead, and does not wait for one", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Lead: person" }));
    await user.click(submit());
    expect(sent()).toMatchObject({ lead_type: "member", lead_id: "user-2" });
    expect(sent().lead_agent_id).toBeUndefined();
    expect(sent().trigger_lead_kickoff).toBeUndefined();
  });

  it("leaves the classic layout asking for its own Lead Agent", async () => {
    look.window = false;
    const user = userEvent.setup();
    open();
    expect(screen.getByTestId("create-project-lead-agent-section")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Lead: agent" }));
    expect(submit()).toBeDisabled();
    expect(mocks.createProject).not.toHaveBeenCalled();
  });
});
