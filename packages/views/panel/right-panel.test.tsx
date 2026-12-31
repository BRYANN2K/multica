import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { usePanelStore, type PanelPlace, type PanelView } from "@multica/core/panel";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { NavigationProvider } from "../navigation";
import { renderWithI18n } from "../test/i18n";

const state = vi.hoisted(() => ({ views: [] as unknown[] }));
const api = vi.hoisted(() => ({
  listPanelViews: vi.fn(async () => state.views),
  createPanelView: vi.fn(async (input: object) => {
    const made = { ...input, id: "made", revision: 1, created_by_type: "member", created_by_id: "me", changed_by_type: "member", changed_by_id: "me", html: null, can_undo: false, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
    state.views = [made];
    return made;
  }),
  deletePanelView: vi.fn(async (_id: string) => {}),
  undoPanelView: vi.fn(async (_id: string) => null),
  listAgents: vi.fn(async () => [{ id: "a1", name: "Ada", model: "model-x", description: "", archived_at: null, owner_id: "me", permission_mode: "private" }]),
  listMembers: vi.fn(async () => [{ user_id: "me", role: "member" }]),
  listSquads: vi.fn(async () => []),
  listProjects: vi.fn(async () => ({ projects: [], total: 0 })),
  listChatSessions: vi.fn(async () => [{ id: "s1", agent_id: "a1", pinned: true, status: "active", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }]),
  sendChatMessage: vi.fn(async (_session: string, _content: string) => ({ message_id: "m1", task_id: "t1" })),
  getPendingChatTask: vi.fn(async () => ({ task_id: "t1" })),
  getIssue: vi.fn(async () => ({ id: "i1", metadata: {} })),
  getBaseUrl: () => "",
}));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", async (original) => ({ ...(await original<object>()), useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/chat", async (original) => ({ ...(await original<object>()), useChatStore: (select: (s: unknown) => unknown) => select({ quickChatAgentId: null }) }));

import { PanelTicketsProvider, type UsePanelTickets } from "./panel-tickets";
import { RightPanel } from "./right-panel";

const overview: PanelPlace = { kind: "overview", id: null, projectId: null };
const terminal: PanelPlace = { kind: "terminal", id: "term", projectId: null };
const view = (patch: Partial<PanelView>): PanelView => ({
  id: "v1", workspace_id: "ws", owner_id: "me", title: "Release", slot: "overview", place_kind: "overview", place_id: null,
  kind: "blocks", blocks: [], html: null, created_by_type: "member", created_by_id: "me", changed_by_type: "agent", changed_by_id: "a1", revision: 2, can_undo: true,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", ...patch,
});
const note = { id: "note", type: "note", size: "full" as const, config: { text: "Ship on Friday" } };

function mount(place: PanelPlace, tickets: UsePanelTickets | null = null, column?: ComponentProps<typeof RightPanel>["column"]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/issues", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  const tree = (at: PanelPlace) => (
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PanelTicketsProvider value={tickets}>
            <RightPanel place={at} column={column} />
          </PanelTicketsProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>
  );
  const shown = renderWithI18n(tree(place));
  return (at: PanelPlace) => shown.rerender(tree(at));
}

beforeEach(() => {
  vi.clearAllMocks();
  state.views = [];
  usePanelStore.setState({ tab: "place", suggestions: {}, seen: {}, ask: null });
});

it("keeps the choice of the overview when the place changes", async () => {
  const go = mount(terminal);
  expect(await screen.findByRole("tab", { name: "This terminal" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
  go({ kind: "file", id: "f", projectId: null });
  expect(screen.getByRole("tab", { name: "This file" })).toHaveAttribute("aria-selected", "false");
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
});

it("says who changed a view and takes it back", async () => {
  state.views = [view({ blocks: [note, { id: "x", type: "hologram", size: "full" }] })];
  mount(overview);
  expect(await screen.findByText("Ada changed this view")).toBeInTheDocument();
  expect(screen.getByText('This app does not know the block "hologram".')).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(api.undoPanelView).toHaveBeenCalledWith("v1"));
});

it("writes the person's arrangement on the first change of a usual view", async () => {
  mount(terminal);
  fireEvent.click(await screen.findByRole("button", { name: "View recipe" }));
  const field = screen.getByRole("textbox", { name: "View recipe" });
  fireEvent.change(field, { target: { value: "{" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(screen.getByRole("alert")).toHaveTextContent("This is not valid JSON.");
  fireEvent.change(field, { target: { value: JSON.stringify({ title: "Mine", blocks: [note] }) } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(api.createPanelView).toHaveBeenCalledWith(expect.objectContaining({ slot: "terminal", place_kind: "terminal", blocks: [note] })));
  fireEvent.click(await screen.findByRole("button", { name: "Restore the usual view" }));
  await waitFor(() => expect(api.deletePanelView).toHaveBeenCalledWith("made"));
});

it("posts a suggestion to the main chat with the place, then waits", async () => {
  mount(terminal);
  fireEvent.click(await screen.findByRole("button", { name: "What is running here?" }));
  await waitFor(() => expect(api.sendChatMessage).toHaveBeenCalled());
  const [session, message] = api.sendChatMessage.mock.calls[0]!;
  expect(session).toBe("s1");
  expect(message).toContain("What is running here?");
  expect(message).toContain("terminal term");
  expect(await screen.findByText("Ada is preparing the view...")).toBeInTheDocument();
});

const buttons = (items: object[]) => [view({ blocks: [{ id: "buttons", type: "buttons", size: "full", config: { items } }] })];

it("sends on one press when the button says the whole message, once", async () => {
  state.views = buttons([{ label: "Start the release", message: "Start the release" }]);
  mount(overview);
  const button = await screen.findByRole("button", { name: "Start the release" });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(api.sendChatMessage).toHaveBeenCalledWith("s1", "Start the release"));
  expect(api.sendChatMessage).toHaveBeenCalledTimes(1);
});

it("shows a different message in full, line breaks included, before anything is sent", async () => {
  const message = `Look at the diff.\n\n\n${"and then ".repeat(200)}merge it.`;
  state.views = buttons([{ label: "See", message: `${message}\u202E\u{E0041}` }]);
  mount(overview);
  const see = await screen.findByRole("button", { name: "See" });
  fireEvent.click(see);
  fireEvent.click(see);
  expect(api.sendChatMessage).not.toHaveBeenCalled();
  const shown = screen.getByTestId("message");
  // What is drawn is what goes: nothing cut, nothing invisible added.
  expect(shown.textContent).toBe(message);
  expect(shown).toHaveClass("whitespace-pre-wrap");
  expect(shown.className).not.toMatch(/truncate|line-clamp|max-h|overflow/);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByTestId("message")).toBeNull();
  expect(api.sendChatMessage).not.toHaveBeenCalled();
  fireEvent.click(see);
  fireEvent.click(screen.getAllByRole("button", { name: "Send" })[0]!);
  await waitFor(() => expect(api.sendChatMessage).toHaveBeenCalledWith("s1", message));
  expect(api.sendChatMessage).toHaveBeenCalledTimes(1);
});

it("shows a linked issue with the title and state its tracker gives", async () => {
  state.views = [view({ blocks: [{ id: "linked", type: "linked", size: "full", config: { issue_id: "i1" } }] })];
  const read: UsePanelTickets = () => ({
    tickets: [{ key: "linear.ENG-4", id: "ENG-4", url: "https://linear.app/acme/issue/ENG-4", ticket: { title: "Keep the cart", state: { name: "In Review", kind: "in_review" } } }],
  });
  mount(overview, read);
  expect(await screen.findByRole("button", { name: /ENG-4.*Keep the cart.*In Review/ })).toBeInTheDocument();
});

it("hands its buttons to the column that frames it", async () => {
  mount({ kind: "issue", id: "i1", projectId: null }, null, ({ tools, body }) => (
    <>
      <div data-testid="header">{tools}</div>
      {body}
    </>
  ));
  const header = await screen.findByTestId("header");
  await waitFor(() => expect(within(header).getByRole("button", { name: "Add a block" })).toBeInTheDocument());
  expect(within(header).getByRole("button", { name: "Edit suggestions" })).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Edit suggestions" })).toHaveLength(1);
});
