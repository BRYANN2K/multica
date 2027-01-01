// @vitest-environment jsdom
/** The screens under strain: crowds, many factories, errors, no right, two editors. */

import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFactoryUiStore } from "@multica/core/factory-ui";
import { buildIssueStatusCatalog } from "@multica/core/issue-statuses";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow } from "@multica/core/types";
import { agentListOptions, memberListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { renderWithI18n } from "../test/i18n";
import { WindowHostProvider, type WindowHost } from "../window/window-host";
import { draftOf } from "./draft";
import { FactoryEditor } from "./factory-editor";
import { FactoryList } from "./factory-list";
import { MapScreen } from "./map-screen";

const { server, workflows } = vi.hoisted(() => ({
  server: { live: null as unknown, fail: false, refuse: "" },
  workflows: { current: [] as unknown[] },
}));

vi.mock("@multica/core/api", async () => ({
  api: {
    getFactoryLive: async () => {
      // A refusal, so the query gives up at once instead of trying again.
      if (server.fail) throw new (await import("@multica/core/api/errors")).ApiError("down", 400, "Bad Request");
      return { ...(server.live as object), supported: true };
    },
    getFactorySummaries: async () => ({ workflows: [], supported: true }),
    saveFactoryDraft: async () => {
      const { ApiError } = await import("@multica/core/api/errors");
      throw new ApiError("someone else changed the draft of this workflow", 409, "Conflict", { code: server.refuse });
    },
    listFactoryTasks: async () => ({ tasks: [], total: 0, next_cursor: null, supported: true }),
    listIssues: async () => ({ issues: [], total: 0 }),
  },
  ApiError: (await import("@multica/core/api/errors")).ApiError,
  clientErrorMessage: () => null,
  parseWithFallback: (value: unknown) => value,
}));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "user-1" } }) }));
vi.mock("../chat/use-start-chat-with-draft", () => ({ useStartChatWithDraft: () => null }));
vi.mock("../navigation", () => ({
  AppLink: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useNavigation: () => ({ pathname: "/acme/issues", searchParams: new URLSearchParams(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "ws-1", name: "Acme" }),
  useWorkspacePaths: () => ({ agentDetail: () => "/", memberDetail: () => "/", squadDetail: () => "/", issueDetail: () => "/" }),
}));
vi.mock("@multica/core/issue-statuses/hooks", () => ({ useIssueStatuses: () => buildIssueStatusCatalog([] as never) }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: () => "Builder" }) }));
vi.mock("@multica/core/issue-workflows", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/issue-workflows")>()),
  useIssueWorkflows: () => ({ workflows: workflows.current, isLoaded: true }),
  useCreateIssueWorkflow: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateIssueWorkflow: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../common/actor-avatar", () => ({ ActorAvatar: ({ actorId }: { actorId: string }) => <span data-testid={`avatar-${actorId}`} /> }));

const step = (status_key: string) => ({ status_key, handler: { type: "none" as const }, instructions: "" });
const workflow = (rest: Partial<FactoryWorkflow> = {}): FactoryWorkflow => ({
  id: "wf-1", workspace_id: "ws-1", name: "Delivery", description: "", is_default: true, owner_id: null,
  project_ids: [], created_at: "", updated_at: "1",
  steps: [step("todo"), step("in_progress"), step("in_review"), step("done"), step("cancelled")],
  ...rest,
});

function render(element: (w: FactoryWorkflow) => React.ReactElement, first = workflow()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(projectListOptions("ws-1").queryKey, [] as never);
  qc.setQueryData(agentListOptions("ws-1").queryKey, [] as never);
  qc.setQueryData(memberListOptions("ws-1").queryKey, [{ user_id: "user-2", name: "Robin" }] as never);
  qc.setQueryData(squadListOptions("ws-1").queryKey, [] as never);
  const page = (w: FactoryWorkflow) => <QueryClientProvider client={qc}>{element(w)}</QueryClientProvider>;
  const result = renderWithI18n(page(first));
  return { ...result, change: (w: FactoryWorkflow) => result.rerender(page(w)) };
}

function editor(canEdit: boolean) {
  return function renderEditor(w: FactoryWorkflow) {
    return <FactoryEditor workflow={w} seed={draftOf(w)} storageId="wf-1" canEdit={canEdit} canDuplicate={false} canCreateStatus={false} onCreated={vi.fn()} />;
  };
}

const order = () => [...document.querySelectorAll("[data-step]")].map((e) => (e as HTMLElement).dataset.step);
const card = (key: string) => document.querySelector(`[data-step-button="${key}"]`)!;

afterEach(() => {
  cleanup();
  useFactoryUiStore.setState({ drafts: {} });
  server.live = null;
  server.fail = false;
  server.refuse = "";
  workflows.current = [];
});

describe("editing by keyboard", () => {
  it("moves a step with Alt and an arrow, and says where it went", async () => {
    render(editor(true));
    fireEvent.keyDown(card("in_review"), { key: "ArrowLeft", altKey: true });
    await waitFor(() => expect(order()).toEqual(["todo", "in_review", "in_progress"]));
    expect(screen.getByText(/moved to place 2 of 3/)).toBeTruthy();
  });

  it("offers no way to change anything without the right to", () => {
    render(editor(false));
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a step" })).toBeNull();
    fireEvent.keyDown(card("in_review"), { key: "ArrowLeft", altKey: true });
    expect(order()).toEqual(["todo", "in_progress", "in_review"]);
  });
});

describe("two people editing", () => {
  it("says who saved a draft meanwhile and lets this person choose", async () => {
    const view = render(editor(true));
    fireEvent.keyDown(card("in_review"), { key: "ArrowLeft", altKey: true });
    await waitFor(() => expect(order()[1]).toBe("in_review"));
    const theirs = { ...draftOf(workflow()), name: "Robin's delivery", updated_at: "2026-02-01T00:00:00Z", updated_by: "user-2" };
    view.change(workflow({ draft: theirs }));
    expect(await screen.findByText(/Robin is editing this factory too/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take theirs" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();
  });
});

describe("a save the server refuses", () => {
  it.each([
    ["workflow_draft_changed", /This draft changed in another window/],
    ["workflow_changed", /Someone published a new version/],
  ])("opens the banner for %s and keeps the server's sentence to itself", async (code, banner) => {
    server.refuse = code;
    render(editor(true));
    fireEvent.keyDown(card("in_review"), { key: "ArrowLeft", altKey: true });
    expect(await screen.findByText(banner, undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByText(/someone else changed/)).toBeNull();
    expect(order()[1]).toBe("in_review");
  });
});

const live = (more: Record<string, unknown>) => ({
  workflow_id: "wf-1", lost: 0, days: 30, generated_at: "",
  steps: [{ status_key: "in_progress", total: 40, by_state: { failed: 0, waits: 0, working: 40, queued: 0, idle: 0 }, median_seconds: null, passages: 0, returns: 0, agent_ids: [], tasks: [], ...more }],
});

// Each waits for the map's data to load; a busy machine can take more than the default second.
const SLOW = { timeout: 10_000 };

describe("the live map", { timeout: 20_000 }, () => {
  it("leaves instructions out of idle live cards and keeps them in the editor", async () => {
    server.live = live({ total: 0 });
    const first = workflow();
    first.steps[1]!.handler = { type: "agent", id: "agent-1" };
    first.steps[1]!.instructions = "Check the change\nRecord the result";
    const view = render((w) => <MapScreen workflow={w} />, first);
    await waitFor(() => expect(card("in_progress")).toBeTruthy());
    expect(screen.queryByText("Check the change")).toBeNull();
    view.unmount();
    render(editor(true), first);
    expect(screen.getByText("Check the change")).toBeTruthy();
    fireEvent.click(card("in_progress"));
    expect(await screen.findByText("Record the result")).toBeTruthy();
  });

  it("shows three of forty agents and counts the rest", async () => {
    server.live = live({ agent_ids: Array.from({ length: 40 }, (_, i) => `agent-${i}`) });
    render((w) => <MapScreen workflow={w} />);
    expect(await screen.findByText("+37", undefined, SLOW)).toBeTruthy();
    expect(screen.getAllByTestId(/^avatar-agent-/)).toHaveLength(3);
  });

  it("keeps the map and says so when the server fails, without claiming zero finished", async () => {
    server.fail = true;
    render((w) => <MapScreen workflow={w} />);
    expect(await screen.findByRole("button", { name: "Try again" }, SLOW)).toBeTruthy();
    expect(card("in_progress")).toBeTruthy();
    expect(document.querySelector('[data-step-button="done"]')!.textContent).toContain("–");
  });

  it("says the numbers are old while offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render((w) => <MapScreen workflow={w} />);
    expect(await screen.findByText(/You are offline/, undefined, SLOW)).toBeTruthy();
    online.mockRestore();
  });

  it("hides return wires at rest in live mode and reveals them on step hover", async () => {
    server.live = live({ total: 0 });
    const withReturn = workflow({
      steps: [
        { ...step("todo"), route_by_instructions: true, handler: { type: "agent" as const, id: "a1" }, instructions: "Go to {{status:in_progress}} or jump to {{status:done}}" },
        step("in_progress"),
        { ...step("in_review"), back_status_key: "in_progress" },
        step("done"),
      ],
    });
    render((w) => <MapScreen workflow={w} />, withReturn);
    await waitFor(() => expect(card("in_review")).toBeTruthy());
    // Direct consecutive route (todo -> in_progress) stays visible at rest; non-adjacent jump (todo -> done) and return wire stay hidden.
    const adjacentRoute = document.querySelector<SVGGElement>('[data-route="route:todo>in_progress"]');
    const jumpRoute = document.querySelector<SVGGElement>('[data-route="route:todo>done"]');
    const backRoute = document.querySelector<SVGGElement>('[data-route-kind="back"]');
    expect(adjacentRoute?.getAttribute("opacity")).toBe("1");
    expect(jumpRoute?.getAttribute("opacity")).toBe("0");
    expect(backRoute).toBeTruthy();
    expect(backRoute?.getAttribute("opacity")).toBe("0");

    fireEvent.mouseEnter(document.querySelector('[data-step="in_review"]')!.parentElement!);
    expect(backRoute?.getAttribute("opacity")).toBe("0.92");

    fireEvent.mouseLeave(document.querySelector('[data-step="in_review"]')!.parentElement!);
    expect(backRoute?.getAttribute("opacity")).toBe("0");
  });

  it("filters steps dynamically when clicking a lane in LanesBand", async () => {
    server.live = live({ total: 0 });
    const withLanes = workflow({
      lanes: [
        { key: "fast", name: "Fast", rule: "Small fixes" },
        { key: "full", name: "Full", rule: "Features" },
      ],
      steps: [
        step("todo"),
        { ...step("in_progress"), lane_keys: ["fast"] },
        { ...step("in_review"), lane_keys: ["full"] },
        step("done"),
      ],
    });
    render((w) => <MapScreen workflow={w} />, withLanes);
    const fastLane = (await screen.findByText("Fast", undefined, SLOW)).closest("button")!;
    fireEvent.click(fastLane);
    expect(fastLane.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('[data-step="in_review"]')?.className).toContain("opacity-40");
    expect(document.querySelector('[data-step="in_progress"]')?.className).not.toContain("opacity-40");
    // Clicking again clears the filter.
    fireEvent.click(fastLane);
    expect(fastLane.hasAttribute("aria-pressed")).toBe(false);
    expect(document.querySelector('[data-step="in_review"]')?.className).not.toContain("opacity-40");
  });

  it("opens clicked task chips in the right split pane when inside the desktop full window", async () => {
    const open = vi.fn();
    const host: WindowHost = {
      place: { kind: "overview", id: null, projectId: null },
      open,
      terminals: [],
      stopTerminal: vi.fn(),
    };
    server.live = live({
      total: 1,
      by_state: { failed: 0, waits: 0, working: 1, queued: 0, idle: 0 },
      tasks: [{ id: "task-99", identifier: "EX-99", title: "Ship split view", state: "working", running_agent_id: null }],
    });
    render((w) => (
      <WindowHostProvider host={host}>
        <MapScreen workflow={w} />
      </WindowHostProvider>
    ));
    const chip = await screen.findByRole("button", { name: /EX-99/ }, SLOW);
    fireEvent.click(chip);
    expect(open).toHaveBeenCalledWith({ kind: "issue", id: "task-99" }, { beside: true });
  });
});

describe("many factories", () => {
  it("lists sixty and finds one by its name", async () => {
    workflows.current = Array.from({ length: 60 }, (_, i) => workflow({ id: `wf-${i}`, name: `Factory ${i + 1}`, is_default: false }));
    render(() => <FactoryList onOpen={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search factories" }), { target: { value: "Factory 42" } });
    expect(await screen.findByRole("button", { name: "Open Factory 42" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Factory 1" })).toBeNull();
  });
});
