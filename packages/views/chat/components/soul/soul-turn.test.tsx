import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { I18nProvider } from "@multica/core/i18n/react";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { runtimeListOptions } from "@multica/core/runtimes";
import { agentListOptions, workspaceListOptions } from "@multica/core/workspace/queries";
import { TooltipProvider } from "@multica/ui/components/ui/tooltip";
import enAgents from "../../../locales/en/agents.json";
import enChat from "../../../locales/en/chat.json";
import enCommon from "../../../locales/en/common.json";
import enSoul from "../../../locales/en/soul.json";
import { ChatThinkingStream, type ChatThinkingStreamProps } from "../chat-thinking-stream";
import { resetChatViewMemory } from "../chat-view-memory";
import { ChatSoulProvider } from "./chat-soul";

// The orb's effort follows the discussion in front; none is open here.
vi.mock("@multica/core/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/chat")>()),
  useChatStore: (selector: (s: { activeSessionId: string | null }) => unknown) =>
    selector({ activeSessionId: null }),
}));

const RESOURCES = { en: { common: enCommon, chat: enChat, agents: enAgents, soul: enSoul } };
const AGENT = { id: "a1", name: "Ada", runtime_id: "r1" };

function view(props: Partial<ChatThinkingStreamProps>) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(workspaceListOptions().queryKey, [{ id: "ws", slug: "acme" }] as never);
  client.setQueryData(agentListOptions("ws").queryKey, [AGENT] as never);
  client.setQueryData(runtimeListOptions("ws").queryKey, [] as never);
  return (
    <QueryClientProvider client={client}>
      <WorkspaceSlugProvider slug="acme">
        <TooltipProvider>
          <I18nProvider locale="en" resources={RESOURCES}>
            <ChatSoulProvider agentId="a1">
              <ChatThinkingStream foldKey="task-1" items={[]} isStreaming isActivePhase {...props} />
            </ChatSoulProvider>
          </I18nProvider>
        </TooltipProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>
  );
}

const ITEMS = [{ seq: 1, type: "tool_use" as const, tool: "Bash", callId: "b", input: { command: "make test" } }];
const orb = () => document.querySelector('[data-slot="soul-orb"]');

afterEach(() => {
  resetChatViewMemory();
  act(() => useChatLookStore.getState().setSouls(true));
});

describe("a turn with the agent's light", () => {
  it("is a button that says who, what and the current action, and folds the steps", () => {
    render(view({ items: ITEMS, pendingTask: { task_id: "task-1", status: "running" } }));
    const head = screen.getByRole("button", { name: /^Ada, Running a command: .*make test/ });
    expect(head.querySelector('[data-slot="soul-live"]')).not.toBeNull();
    expect(orb()).toHaveAttribute("data-activity", "running");
    expect(head).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the waits as visible as before", () => {
    render(view({ pendingTask: { task_id: "task-1", status: "waiting_local_directory", wait_reason: "Acme" } }));
    expect(screen.getByText("Waiting for Acme")).toBeInTheDocument();
    expect(orb()).toHaveAttribute("data-activity", "waiting");
  });

  it("leaves a still mark with the time it took once the answer starts", () => {
    vi.useFakeTimers();
    const { rerender } = render(view({ items: ITEMS, pendingTask: { task_id: "task-1", status: "running" } }));
    rerender(view({ items: ITEMS, isStreaming: false, isActivePhase: false, elapsedMs: 134_000 }));
    expect(screen.getByRole("button", { name: /^Ada, Done: Worked for 2m 14s/ })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="soul-live"]')).toBeNull();
    act(() => vi.advanceTimersByTime(300));
    expect(orb()).toHaveStyle({ width: "24px" });
    vi.useRealTimers();
  });

  it("shows a failed turn as failed", () => {
    render(view({ items: ITEMS, isStreaming: false, isActivePhase: false, interrupted: true }));
    expect(orb()).toHaveAttribute("data-activity", "failed");
  });

  it("has today's look with the setting off", () => {
    act(() => useChatLookStore.getState().setSouls(false));
    render(view({ items: ITEMS, pendingTask: { task_id: "task-1", status: "running" } }));
    expect(orb()).toBeNull();
    expect(document.querySelector('[data-slot="thinking-pixel-mark"]')).not.toBeNull();
  });
});
