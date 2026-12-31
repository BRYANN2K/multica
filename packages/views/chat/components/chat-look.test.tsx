import type { ReactNode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import type { Agent, ChatMessage, ChatSession } from "@multica/core/types";
import type { TimelineItem } from "../../common/task-transcript";
import { TooltipProvider } from "@multica/ui/components/ui/tooltip";
import enChat from "../../locales/en/chat.json";
import enAgents from "../../locales/en/agents.json";
import enCommon from "../../locales/en/common.json";

const peek = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn(), id: null as string | null }));

vi.mock("../../issues/surface/peek-context", () => ({
  useIssuePeekActions: () => peek,
  useIssuePeekId: () => peek.id,
}));
vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({ agentDetail: (id: string) => `/agents/${id}`, chatSession: (id: string) => `/chat/${id}` }),
}));
vi.mock("@multica/core/chat/mutations", () => ({
  useUpdateChatSession: () => ({ mutate: vi.fn() }),
  useDeleteChatSession: () => ({ mutate: vi.fn() }),
  useSetChatSessionArchived: () => ({ mutate: vi.fn() }),
}));
vi.mock("@multica/core/chat", async (original) => ({
  ...(await original<object>()),
  useChatStore: (selector: (state: { setActiveSession: () => void }) => unknown) => selector({ setActiveSession: vi.fn() }),
}));
vi.mock("../../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("./chat-wakeups", () => ({ ChatWakeupHeaderButton: () => null, useChatWakeups: () => [] }));
vi.mock("../../navigation", () => ({
  AppLink: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a>,
  useNavigation: () => ({ push: vi.fn() }),
}));

import { CHAT_COLUMN } from "./chat-column";
import { CHAT_PAGE_COLUMN, ChatLookContext } from "./chat-look";
import { ChatSessionHeader } from "./chat-session-header";
import { ChatThinkingStream } from "./chat-thinking-stream";
import { resetChatViewMemory } from "./chat-view-memory";

const RESOURCES = { en: { chat: enChat, agents: enAgents, common: enCommon } };
const wrap = (node: ReactNode, page = true) => (
  <TooltipProvider>
    <I18nProvider locale="en" resources={RESOURCES}>
      {page ? <ChatLookContext value="page">{node}</ChatLookContext> : node}
    </I18nProvider>
  </TooltipProvider>
);

const command = (seq: number, text: string): TimelineItem =>
  ({ seq, type: "tool_use", tool: "Bash", input: { command: text }, created_at: new Date(0).toISOString() }) as TimelineItem;
const STEPS = [command(1, "first"), command(2, "second"), command(3, "third")];
const mark = () => document.querySelector('[data-slot="thinking-pixel-mark"]');

beforeEach(() => {
  resetChatViewMemory();
  peek.id = null;
  vi.clearAllMocks();
});

describe("Chat page look", () => {
  it("AC-C2-1: the messages and the box read one column, 736px unless a page width is set", () => {
    expect(CHAT_COLUMN).toContain("max-w-[var(--chat-column-max,");
    expect(CHAT_PAGE_COLUMN).toBe("[--chat-column-max:var(--content-max-width,46rem)]");
  });

  it("AC-C2-2 and AC-C2-3: a finished turn is one row with its time, and opens on every step in order", () => {
    render(wrap(<ChatThinkingStream foldKey="t" items={STEPS} isStreaming={false} isActivePhase={false} elapsedMs={42_000} />));
    const row = screen.getByRole("button", { name: /Worked for 42s/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(mark()).toBeNull();
    expect(screen.queryByText("first")).toBeNull();

    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    const steps = ["first", "second", "third"].map((text) => screen.getByText(text));
    expect(steps[0]!.compareDocumentPosition(steps[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(steps[1]!.compareDocumentPosition(steps[2]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-C2-4: a running turn says how long it has worked, with its steps under it", () => {
    render(wrap(
      <ChatThinkingStream foldKey="t" items={STEPS} isStreaming isActivePhase startedAt={new Date(Date.now() - 12_000).toISOString()} />,
    ));
    expect(screen.getByText(/^Working for 1[23]s$/)).toBeInTheDocument();
    expect(screen.getByText("third")).toBeInTheDocument();
  });

  it("keeps saying what a waiting turn waits for", () => {
    render(wrap(
      <ChatThinkingStream foldKey="t" items={[]} pendingTask={{ task_id: "t", status: "queued" }} availability="online" isStreaming isActivePhase />,
    ));
    expect(screen.getByText(/^Queued <?\d+s$/)).toBeInTheDocument();
  });

  it("AC-C2-7: outside the page the row keeps its mark", () => {
    render(wrap(<ChatThinkingStream foldKey="t" items={STEPS} isStreaming={false} isActivePhase={false} elapsedMs={42_000} />, false));
    expect(mark()).not.toBeNull();
  });
});

const agent = { id: "agent-1", name: "Ada" } as Agent;
const session = { id: "s", agent_id: "agent-1", title: "First message", status: "active" } as ChatSession;
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const messages = [
  { id: "1", content: `[X-1](mention://issue/${A})` },
  { id: "2", content: `[X-2](mention://issue/${B})` },
] as ChatMessage[];

describe("Chat page header", () => {
  it("names the main chat, and does not offer to rename it", () => {
    render(wrap(<ChatSessionHeader session={session} agent={agent} isMain />));
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Main chat" }));
    expect(screen.getByRole("menuitem", { name: enChat.header.archive })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: enChat.header.rename })).toBeNull();
  });

  it("opens the newest card of the chat, and closes it again", () => {
    const { rerender } = render(wrap(<ChatSessionHeader session={session} agent={agent} messages={messages} />));
    fireEvent.click(screen.getByRole("button", { name: "2 tasks of this chat" }));
    expect(peek.open).toHaveBeenCalledWith(B);

    peek.id = B;
    rerender(wrap(<ChatSessionHeader session={session} agent={agent} messages={[...messages]} />));
    fireEvent.click(screen.getByRole("button", { name: "2 tasks of this chat" }));
    expect(peek.close).toHaveBeenCalledOnce();
  });

  it("shows no card button in a chat without cards", () => {
    render(wrap(<ChatSessionHeader session={session} agent={agent} />));
    expect(screen.queryByRole("button", { name: /of this chat/ })).toBeNull();
  });
});
