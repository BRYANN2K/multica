import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { useSideListStore } from "@multica/core/window";
import { agentListOptions, memberListOptions } from "@multica/core/workspace/queries";
import { NavigationProvider } from "../navigation";
import { renderWithI18n } from "../test/i18n";

const api = vi.hoisted(() => ({ getBaseUrl: () => "" }));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/chat", async (original) => {
  const state = { activeSessionId: null, selectedAgentId: null, quickChatAgentId: null, requestComposerFocus: () => {}, setActiveSession: () => {} };
  const useChatStore = Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state });
  return { ...(await original<object>()), useChatStore };
});
vi.mock("../common/actor-avatar", () => ({ ActorAvatar: () => null }));

import { inboxListOptions } from "@multica/core/inbox/queries";
import { AgentDiscussions } from "./agent-discussions";
import { SideAgents } from "./side-agents";
import { SideRunning } from "./side-running";

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
beforeAll(() => Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 2000 }));
afterAll(() => Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight));
beforeEach(() => useSideListStore.setState({ folded: {}, agentOrder: {}, pinnedAgents: {}, agentLimit: 6 }));

const NOW = new Date().toISOString();
const agents = Array.from({ length: 16 }, (_, i) => ({
  id: `a${i}`,
  name: `Agent ${String(i).padStart(2, "0")}`,
  owner_id: "me",
  visibility: "workspace",
  permission_mode: "public",
  archived_at: null,
}));
const session = (id: string, over: object = {}) => ({
  id,
  agent_id: "a3",
  title: `Talk ${id}`,
  status: "active",
  pinned: false,
  unread_count: 0,
  has_unread: false,
  created_at: NOW,
  updated_at: NOW,
  last_message: { content: `last of ${id}`, role: "assistant", created_at: NOW },
  ...over,
});

function mount(node: React.ReactNode, sessions: object[], seed?: (qc: QueryClient) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  qc.setQueryData(agentListOptions("ws").queryKey, agents as never);
  qc.setQueryData(memberListOptions("ws").queryKey, [{ user_id: "me", role: "owner" }] as never);
  qc.setQueryData(chatSessionsOptions("ws").queryKey, sessions as never);
  seed?.(qc);
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/issues", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>{node}</NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return nav;
}
const agentRows = () => [...document.querySelectorAll<HTMLElement>("[data-bot-row]")].map((el) => el.dataset.botRow);

describe("SideAgents", () => {
  it("shows a handful in a fixed order, and unfolds the others", () => {
    mount(<SideAgents wsId="ws" cards={[]} />, [session("s1", { unread_count: 2, has_unread: true })]);
    // The one with something unread is chosen, and stays at its place in the alphabet.
    expect(agentRows()).toEqual(["a0", "a1", "a2", "a3", "a4", "a5"]);
    expect(screen.getByText("Talk s1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^All agents\s*16$/ })).toHaveAttribute("href", "/acme/agents");
    expect(screen.getByRole("link", { name: "New agent" })).toHaveAttribute("href", "/acme/agents/new");

    fireEvent.click(screen.getByRole("button", { name: "10 more agents" }));
    expect(agentRows()).toHaveLength(16);
  });

  it("keeps a pinned agent in sight and moves one with Alt and an arrow", () => {
    useSideListStore.setState({ pinnedAgents: { a15: true } });
    mount(<SideAgents wsId="ws" cards={[]} />, []);
    expect(agentRows()).toEqual(["a0", "a1", "a2", "a3", "a4", "a15"]);
    const second = document.querySelector<HTMLElement>('[data-bot-row="a1"]')!;
    fireEvent.keyDown(second, { key: "ArrowUp", altKey: true });
    expect(agentRows()?.slice(0, 2)).toEqual(["a1", "a0"]);
    expect(useSideListStore.getState().agentOrder.ws?.slice(0, 2)).toEqual(["a1", "a0"]);
  });

  it("offers the agent's settings and its pin in the menu of its row", async () => {
    const nav = mount(<SideAgents wsId="ws" cards={[]} />, []);
    fireEvent.click(screen.getByRole("button", { name: "Actions for Agent 02" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Agent settings" }));
    expect(nav.push).toHaveBeenCalledWith("/acme/agents/a2");
    fireEvent.click(screen.getByRole("button", { name: "Actions for Agent 02" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pin" }));
    expect(useSideListStore.getState().pinnedAgents).toEqual({ a2: true });
  });

  it("opens a discussion with an agent from the button at the top, and remembers the fold", async () => {
    const nav = mount(<SideAgents wsId="ws" cards={[]} />, []);
    fireEvent.click(screen.getByRole("button", { name: "New discussion" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Agent 07" }));
    // Not the home: the discussions keep their list beside it.
    expect(nav.push).toHaveBeenCalledWith("/acme/chat?agent=a7&here=1");
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    expect(useSideListStore.getState().folded).toEqual({ "section:agents": true });
    expect(agentRows()).toEqual([]);
  });
});

describe("SideAgents under an agent", () => {
  const task = (id: string, issue: string) => ({ id, agent_id: "a0", issue_id: issue, status: "running", created_at: NOW });
  const run = (id: string) => document.querySelector(`[data-side-run="${id}"]`);
  const working = (qc: QueryClient) =>
    qc.setQueryData(agentTaskSnapshotOptions("ws").queryKey, [task("t1", "i1"), task("t2", "i2")] as never);

  it("shows each run in progress and opens its conversation, discussion or not", () => {
    mount(<SideAgents wsId="ws" cards={[]} />, [], working);
    expect(run("i1")).toHaveAttribute("href", "/acme/chat?run=i1&by=a0");
    expect(run("i2")).toHaveAttribute("href", "/acme/chat?run=i2&by=a0");
  });

  it("opens the task when the run waits for an answer: only the task has the question", () => {
    mount(<SideAgents wsId="ws" cards={[]} />, [], (qc) => {
      working(qc);
      qc.setQueryData(inboxListOptions("ws").queryKey, [
        { id: "n1", type: "agent_question", archived: false, issue_id: "i1", actor_type: "agent", actor_id: "a0", title: "Which one?" },
      ] as never);
    });
    expect(run("i1")).toHaveAttribute("href", "/acme/issues/i1");
    expect(run("i2")).toHaveAttribute("href", "/acme/chat?run=i2&by=a0");
  });

  it("keeps the last discussion in sight and unfolds the others in place", () => {
    mount(<SideAgents wsId="ws" cards={[]} />, [
      session("old", { agent_id: "a0", last_message: { content: "x", role: "assistant", created_at: "2020-01-01T00:00:00Z" } }),
      session("new", { agent_id: "a0" }),
    ]);
    expect(screen.getByText("Talk new")).toBeInTheDocument();
    expect(screen.queryByText("Talk old")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 other discussion" }));
    expect(screen.getByText("Talk old")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 other discussion" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("AgentDiscussions", () => {
  const sessions = [
    session("s1", { unread_count: 1, has_unread: true }),
    session("s2"),
    session("s3", { status: "archived" }),
  ];

  it("shows all, unread and archived, and finds one by its title", () => {
    const nav = mount(<AgentDiscussions agentId="a3" />, sessions);
    expect(screen.getByRole("heading", { name: "Discussions with Agent 03" })).toBeInTheDocument();
    expect(screen.getByText("Talk s2")).toBeInTheDocument();
    expect(screen.queryByText("Talk s3")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Unread" }));
    expect(screen.queryByText("Talk s2")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));
    expect(screen.getByText("Talk s3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "s2" } });
    expect(screen.queryByText("Talk s1")).toBeNull();
    fireEvent.click(screen.getByText("Talk s2"));
    expect(nav.push).toHaveBeenCalledWith("/acme/chat?session=s2");
  });

  it("offers to restore or delete an archived one", async () => {
    mount(<AgentDiscussions agentId="a3" initialTab="archived" />, sessions);
    fireEvent.click(screen.getByRole("button", { name: "Actions for Talk s3" }));
    expect(await screen.findByRole("menuitem", { name: "Restore" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
  });
});

describe("SideRunning", () => {
  it("lists what runs now and stops one", async () => {
    const stop = vi.fn(async () => ({}));
    Object.assign(api, { cancelTaskById: stop });
    mount(<SideRunning wsId="ws" agents={agents as never} sessions={[session("s1")] as never} cards={[]} />, [], (qc) =>
      qc.setQueryData(agentTaskSnapshotOptions("ws").queryKey, [
        { id: "t1", agent_id: "a3", issue_id: "", chat_session_id: "s1", status: "running" },
        { id: "t2", agent_id: "a4", issue_id: "", status: "queued" },
      ] as never),
    );
    fireEvent.click(screen.getByRole("button", { name: "1 at work" }));
    expect(await screen.findByRole("link", { name: /Talk s1/ })).toHaveAttribute("href", "/acme/chat?session=s1");
    fireEvent.click(screen.getByRole("button", { name: "Stop Talk s1" }));
    await waitFor(() => expect(stop).toHaveBeenCalledWith("t1"));
  });
});

describe("AgentDiscussions from a server that pages", () => {
  it("puts what waits first and reads the next page as the end comes", async () => {
    const pages = [
      { sessions: [session("old", { updated_at: "2020-01-01T00:00:00Z" }), session("asks", { waits_for_you: true })], next_cursor: "more", paged: true },
      { sessions: [session("older")], next_cursor: null, paged: true },
    ];
    const read = vi.fn(async (params: { cursor?: string }) => pages[params.cursor ? 1 : 0]);
    Object.assign(api, { listChatSessionPage: read, getPendingChatTasks: async () => ({ tasks: [] }) });
    mount(<AgentDiscussions agentId="a3" />, [...pages[0]!.sessions, ...pages[1]!.sessions]);
    await waitFor(() => expect(read).toHaveBeenCalledWith(expect.objectContaining({ cursor: "more", agentId: "a3" }), expect.anything()));
    await waitFor(() => expect(screen.getByText("Talk older")).toBeInTheDocument());
    expect(screen.getAllByRole("heading", { level: 2 })[0]).toHaveTextContent("Waiting for you");
  });
});
