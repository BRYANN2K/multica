import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { issueViewPreferenceOptions } from "@multica/core/issue-views/preferences";
import { useModalStore } from "@multica/core/modals";
import { V1_SIDEBAR_PREFS_SCOPE } from "@multica/core/navigation";
import { projectListOptions } from "@multica/core/projects";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import { agentListOptions } from "@multica/core/workspace/queries";
import { agents, planData, seedPlan, workflow, WS } from "../../projects/components/plan/plan.fixture";
import { StudioAgentsMenu } from "./agents-menu";
import { StudioProjectMenu } from "./project-menu";
import { mountInWorkspace } from "../../test/studio-mount";

const api = vi.hoisted(() => ({ getBaseUrl: () => "", cancelTaskById: vi.fn(async (_id: string) => undefined) }));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/core/chat", async (original) => {
  const state = { activeSessionId: null, selectedAgentId: null, quickChatAgentId: null, requestComposerFocus: () => {}, setActiveSession: () => {} };
  const useChatStore = Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state });
  return { ...(await original<object>()), useChatStore };
});
vi.mock("../../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("../../layout/rail-workspaces", () => ({ RailWorkspaces: () => <button type="button">Acme</button> }));

beforeEach(() => vi.clearAllMocks());

/** A project whose pipeline goes through two studios, and one without. */
function seed(data = planData()) {
  return (qc: Parameters<typeof seedPlan>[0]) => {
    seedPlan(qc, data);
    qc.setQueryData(
      agentListOptions(WS).queryKey,
      agents.map((agent) => ({ ...agent, owner_id: "me", visibility: "workspace", permission_mode: "public" })) as never,
    );
    const child = { ...workflow, id: "studio-wf", is_default: false, project_ids: [] };
    const pipeline = {
      ...workflow,
      id: "pipeline",
      is_default: false,
      project_ids: [],
      steps: [
        { status_key: "idea", handler: { type: "none" }, instructions: "", child_workflow_id: "studio-wf" },
        { status_key: "making", handler: { type: "none" }, instructions: "", child_workflow_id: "studio-wf" },
      ],
    };
    qc.setQueryData(issueWorkflowListOptions(WS).queryKey, { workflows: [data.workflow, child, pipeline], total: 3 } as never);
    qc.setQueryData(projectListOptions(WS).queryKey, {
      projects: [
        { id: "shop", title: "Shop", icon: null, workflow_id: "wf", pipeline_workflow_id: "pipeline", created_at: "2026-01-01" },
        { id: "ops", title: "Ops", icon: null, workflow_id: "wf", created_at: "2026-01-02" },
      ],
      total: 2,
    } as never);
    const doc = { updated_at: "2026-01-01", prefs: {} } as never;
    qc.setQueryData(issueViewPreferenceOptions(WS, V1_SIDEBAR_PREFS_SCOPE).queryKey, doc);
    qc.setQueryData(issueViewPreferenceOptions(WS, { scope_type: "v1_projects" }).queryKey, doc);
  };
}

describe("project menu", () => {
  async function open() {
    mountInWorkspace(<StudioProjectMenu wsId={WS} activeId="shop" />, seed());
    const trigger = await screen.findByRole("button", { name: "Projects: Shop" });
    await userEvent.click(trigger);
    return { trigger, menu: await screen.findByRole("dialog") };
  }

  it("says what each project goes through and what waits in it", async () => {
    const { menu } = await open();
    const shop = within(menu).getByRole("link", { name: /^Shop/ });
    expect(shop).toHaveTextContent("Idea › Making");
    expect(shop).toHaveAttribute("aria-current", "true");
    expect(shop).toHaveAttribute("href", "/acme/factory?project=shop");
    expect(within(shop).getByRole("img", { name: /waiting for you$/ })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Ops" })).toHaveTextContent(/^Ops$/);
    expect(within(menu).getByRole("link", { name: /^All projects/ })).toHaveAttribute("href", "/acme/projects");
  });

  it("opens on the project in view, walks the lines, reaches their actions and gives the focus back", async () => {
    const { trigger, menu } = await open();
    const shop = within(menu).getByRole("link", { name: /^Shop/ });
    await waitFor(() => expect(shop).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}");
    expect(within(menu).getByRole("link", { name: "Ops" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(within(menu).getByRole("button", { name: "New task here: Ops" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(within(menu).getByRole("button", { name: "New project" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("opens the settings of the project in view", async () => {
    const opened = vi.spyOn(useModalStore.getState(), "open");
    const { menu } = await open();
    fireEvent.click(within(menu).getByRole("button", { name: "Project settings" }));
    expect(opened).toHaveBeenCalledWith("project-settings", { project_id: "shop" });
  });
});

describe("agents menu", () => {
  async function open() {
    mountInWorkspace(<StudioAgentsMenu wsId={WS} />, seed());
    const trigger = await screen.findByRole("button", { name: /^Agents, 3 at work$/ });
    await userEvent.click(trigger);
    return { trigger, menu: await screen.findByRole("dialog") };
  }

  it("says what each agent does, and leads to each of its places", async () => {
    const { menu } = await open();
    const kit = menu.querySelector<HTMLElement>('[data-studio-agent="kit"]')!;
    expect(kit).toHaveTextContent("KitMaking, EX-13+2");
    expect(within(kit).getByRole("link", { name: "All discussions: Kit" })).toBeInTheDocument();
    expect(within(kit).getByRole("link", { name: "Agent settings: Kit" })).toHaveAttribute("href", "/acme/agents/kit");
    expect(menu.querySelector('[data-studio-agent="quinn"]')).toHaveTextContent("Idle");
    expect(within(menu).getByRole("link", { name: /^All agents/ })).toHaveAttribute("href", "/acme/agents");
    // One line each: no run gets a line of its own.
    expect(kit.querySelectorAll("[data-menu-line]")).toHaveLength(1);
  });

  it("stops one run, and asks before stopping them all", async () => {
    const { menu } = await open();
    fireEvent.click(within(menu).getAllByRole("button", { name: /^Stop EX-13/ })[0]!);
    await waitFor(() => expect(api.cancelTaskById).toHaveBeenCalledWith("r1"));
    fireEvent.click(within(menu).getByRole("button", { name: "Pause everything" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Stop everything?");
  });

  it("gives the focus back to its button on Escape", async () => {
    const { trigger } = await open();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
