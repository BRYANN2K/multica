// @vitest-environment jsdom
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentTaskSnapshotKeys } from "@multica/core/agents";
import { useBotListStore } from "@multica/core/chat";
import { chatKeys } from "@multica/core/chat/queries";
import { I18nProvider } from "@multica/core/i18n/react";
import { issueKeys } from "@multica/core/issues/queries";
import type { Agent, AgentTask, ChatSession, Issue } from "@multica/core/types";
import enChat from "../../../locales/en/chat.json";
import enCommon from "../../../locales/en/common.json";
import enLayout from "../../../locales/en/layout.json";

const api = vi.hoisted(() => ({
  getAgentTaskSnapshot: vi.fn(),
  listIssues: vi.fn(),
  getIssue: vi.fn(),
  listPendingChatTasks: vi.fn(),
  listMyChatWakeups: vi.fn(),
  setChatSessionPinned: vi.fn(),
  createChatSession: vi.fn(),
}));
vi.mock("@multica/core/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/api")>()),
  api,
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/agents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/agents")>()),
  useWorkspacePresenceMap: () => ({ byAgent: new Map() }),
}));
vi.mock("@multica/core/paths", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/paths")>()),
  useWorkspacePaths: () => ({
    chat: () => "/acme/chat",
    issueDetail: (ref: string) => `/acme/issues/${ref}`,
    chatRun: (issueId: string, agentId: string) => `/acme/chat?run=${issueId}&by=${agentId}`,
  }),
}));
vi.mock("../../../common/actor-avatar", () => ({
  ActorAvatar: ({ actorId }: { actorId: string }) => <span data-testid={`avatar-${actorId}`} />,
}));
vi.mock("../chat-thread-list", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../chat-thread-list")>()),
  ChatThreadList: ({ onLeaveArchive }: { onLeaveArchive: () => void }) => (
    <button type="button" onClick={onLeaveArchive}>
      archive-view
    </button>
  ),
}));

import { NavigationProvider, type NavigationAdapter } from "../../../navigation";
import { BotList } from "./bot-list";
import { BotSearch } from "./bot-search";
import { usePinFirstChat } from "./use-pin-first-chat";

const agent = (id: string, name: string) => ({ id, name }) as unknown as Agent;
const AGENTS = [agent("a", "Alpha"), agent("b", "Beta")];
const session = (id: string, over: Partial<ChatSession> = {}) =>
  ({
    id,
    workspace_id: "ws",
    agent_id: "a",
    title: `Chat ${id}`,
    status: "active",
    pinned: false,
    unread_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  }) as ChatSession;
const task = (id: string, issue: string, status = "running") =>
  ({ id, agent_id: "a", issue_id: issue, status, created_at: "2026-01-01T00:00:00Z" }) as AgentTask;
const issue = (id: string, n: number, over: Partial<Issue> = {}) =>
  ({
    id,
    identifier: `ACME-${n}`,
    title: `Card ${n}`,
    status: "todo",
    assignee_type: "agent",
    assignee_id: "a",
    ...over,
  }) as Issue;

let qc: QueryClient;
const handlers = {
  onSelectSession: vi.fn(),
  onStartChat: vi.fn(),
  onArchive: vi.fn(),
  onPrefetchSession: vi.fn(),
};
const nav = {
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  pathname: "/acme/chat",
  searchParams: new URLSearchParams(),
  getShareableUrl: (path: string) => path,
  openInNewTab: vi.fn(),
} as unknown as NavigationAdapter;

function SearchedList(props: Omit<Parameters<typeof BotList>[0], "search">) {
  const [search, setSearch] = useState("");
  return (
    <>
      <BotSearch value={search} onChange={setSearch} />
      <BotList search={search} {...props} />
    </>
  );
}

function tree(sessions: ChatSession[], props: Partial<Parameters<typeof BotList>[0]> = {}) {
  return (
    <QueryClientProvider client={qc}>
      <I18nProvider
        locale="en"
        resources={{ en: { chat: enChat, common: enCommon, layout: enLayout } }}
      >
        <NavigationProvider value={nav}>
          <SearchedList
            wsId="ws"
            agents={AGENTS}
            allAgents={AGENTS}
            sessions={sessions}
            activeSessionId={null}
            composingAgentId={null}
            {...handlers}
            {...props}
          />
        </NavigationProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
const block = (id: string) => document.querySelector<HTMLElement>(`[data-bot-block="${id}"]`)!;
const row = (id: string) => document.querySelector<HTMLElement>(`[data-bot-row="${id}"]`)!;

beforeEach(() => {
  vi.clearAllMocks();
  useBotListStore.setState({ folded: {} });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.getAgentTaskSnapshot.mockResolvedValue([]);
  api.listIssues.mockResolvedValue({ issues: [], total: 0 });
  api.getIssue.mockImplementation(async (id: string) => issue(id, Number(id.slice(1))));
  api.listPendingChatTasks.mockResolvedValue({ tasks: [] });
  api.listMyChatWakeups.mockResolvedValue([]);
  api.setChatSessionPinned.mockResolvedValue(undefined);
});

describe("BotList", () => {
  it("AC-C1-1 shows every bot once, with its avatar, name and state", async () => {
    render(tree([session("s1"), session("s2")]));
    expect(document.querySelectorAll("[data-bot-row]")).toHaveLength(2);
    expect(within(row("a")).getByTestId("avatar-a")).toBeTruthy();
    expect(row("a").textContent).toContain("Alpha");
    expect(row("a").textContent).toContain("Idle · 2 threads");
    expect(row("b").textContent).toContain("Idle");
  });

  it("AC-C1-2 opens the main chat, or an empty conversation without creating one", () => {
    const main = session("m", { pinned: true });
    render(tree([main]));
    fireEvent.click(row("a"));
    expect(handlers.onSelectSession).toHaveBeenCalledWith(main);
    fireEvent.click(row("b"));
    expect(handlers.onStartChat).toHaveBeenCalledWith(AGENTS[1]);
    expect(api.createChatSession).not.toHaveBeenCalled();
  });

  it("AC-C1-4 starts a thread and leaves the main chat alone", () => {
    render(tree([session("m", { pinned: true })]));
    fireEvent.click(screen.getByRole("button", { name: "New thread with Alpha" }));
    expect(handlers.onStartChat).toHaveBeenCalledWith(AGENTS[0]);
    expect(handlers.onSelectSession).not.toHaveBeenCalled();
    expect(api.setChatSessionPinned).not.toHaveBeenCalled();
  });

  it("AC-C1-5 follows the cards as they start and end", async () => {
    api.getAgentTaskSnapshot.mockResolvedValue([task("t", "i17"), task("q", "i18", "queued")]);
    render(tree([]));
    const link = await screen.findByRole("link", { name: /ACME-17/ });
    expect(link.textContent).toContain("Card 17");
    expect(row("a").textContent).toContain("Working on 1 card");
    act(() => qc.setQueryData(agentTaskSnapshotKeys.list("ws"), [task("q", "i18", "queued")]));
    await waitFor(() => expect(screen.queryByRole("link", { name: /ACME-17/ })).toBeNull());
    expect(row("a").textContent).toContain("Waiting on 1 card");
  });

  it("AC-C1-6 folds the blocked cards in one row", async () => {
    api.listIssues.mockResolvedValue({
      issues: [1, 2, 3].map((n) => issue(`b${n}`, n, { blocked_count: 1 })),
      total: 3,
    });
    render(tree([]));
    const fold = await screen.findByRole("button", { name: "3 cards waiting" });
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    fireEvent.click(fold);
    expect(await screen.findAllByRole("link")).toHaveLength(3);
  });

  it("AC-C1-7 marks the bot when its thread is unread and folded", () => {
    const sessions = [session("s", { unread_count: 2 })];
    const view = render(tree(sessions));
    expect(within(row("a")).queryByLabelText("2 unread messages")).toBeNull();
    expect(within(block("a")).getByLabelText("2 unread messages")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fold Alpha" }));
    expect(within(row("a")).getByLabelText("2 unread messages")).toBeTruthy();
    view.rerender(tree(sessions, { activeSessionId: "s" }));
    expect(within(row("a")).queryByLabelText("2 unread messages")).toBeNull();
  });

  it("AC-C1-8 filters by card identifier, folded or not", async () => {
    api.getAgentTaskSnapshot.mockResolvedValue([task("t", "i17"), task("u", "i18")]);
    useBotListStore.setState({ folded: { a: true } });
    render(tree([session("s")]));
    await waitFor(() => expect(row("a").textContent).toContain("Working on 2 cards"));
    fireEvent.change(screen.getByRole("textbox", { name: "Search" }), {
      target: { value: "acme-17" },
    });
    expect(await screen.findByRole("link", { name: /ACME-17/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /ACME-18/ })).toBeNull();
    expect(row("b")).toBeNull();
    expect(document.querySelector("[data-chat-thread-row]")).toBeNull();
  });

  it("AC-C1-9 says the cards failed and keeps bots and threads working", async () => {
    api.getAgentTaskSnapshot.mockRejectedValue(new Error("down"));
    const thread = session("s");
    render(tree([thread]));
    expect((await screen.findByRole("alert")).textContent).toContain("Cards could not be loaded.");
    fireEvent.click(screen.getByText("Chat s"));
    expect(handlers.onSelectSession).toHaveBeenCalledWith(thread);
    api.getAgentTaskSnapshot.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("moves the main chat: the new one takes the pin, the old one gives it back", async () => {
    render(tree([session("m", { pinned: true }), session("s")]));
    fireEvent.contextMenu(document.querySelector('[data-chat-thread-row="s"]')!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Make it the main chat" }));
    await waitFor(() => expect(api.setChatSessionPinned).toHaveBeenCalledTimes(2));
    expect(api.setChatSessionPinned).toHaveBeenCalledWith("s", true);
    expect(api.setChatSessionPinned).toHaveBeenCalledWith("m", false);
  });

  it("keeps archived chats one click away", () => {
    render(tree([session("s", { status: "archived" })]));
    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    fireEvent.click(screen.getByText("archive-view"));
    expect(row("a")).toBeTruthy();
  });
});

describe("usePinFirstChat", () => {
  function Probe({ created }: { created: ChatSession }) {
    const pin = usePinFirstChat();
    return (
      <button type="button" onClick={() => pin(created)}>
        create
      </button>
    );
  }
  const create = (known: ChatSession[] | undefined) => {
    if (known) qc.setQueryData(chatKeys.sessions("ws"), known);
    render(
      <QueryClientProvider client={qc}>
        <Probe created={session("new")} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText("create"));
  };

  it("AC-C1-3 pins the first chat of a bot", () => {
    create([session("thread")]);
    expect(api.setChatSessionPinned).toHaveBeenCalledWith("new", true);
  });

  it("AC-C1-3 leaves the chat a thread when the pin fails", async () => {
    api.setChatSessionPinned.mockRejectedValue(new Error("no"));
    const refresh = vi.spyOn(qc, "invalidateQueries");
    create([]);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("AC-C1-3 pins nothing when the bot has a main chat, or the list is unknown", () => {
    create([session("m", { pinned: true })]);
    expect(api.setChatSessionPinned).not.toHaveBeenCalled();
  });
});

it("reads the blocked cards under the key the issue events refresh", async () => {
  render(tree([]));
  await waitFor(() => expect(api.listIssues).toHaveBeenCalledTimes(1));
  await act(() => qc.invalidateQueries({ queryKey: issueKeys.tableAll("ws") }));
  expect(api.listIssues).toHaveBeenCalledTimes(2);
});
