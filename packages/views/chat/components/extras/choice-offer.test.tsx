import { createRef, useRef, useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ApiClient, setApiInstance } from "@multica/core/api";
import { createAuthStore, registerAuthStore } from "@multica/core/auth";
import { createChatStore, registerChatStore, useChatStore } from "@multica/core/chat";
import { I18nProvider } from "@multica/core/i18n/react";
import { createQueryClient } from "@multica/core/query-client";
import type { ChatMessage, StorageAdapter } from "@multica/core/types";
import enCommon from "../../../locales/en/common.json";
import enChat from "../../../locales/en/chat.json";
import enEditor from "../../../locales/en/editor.json";
import enIssues from "../../../locales/en/issues.json";
import { NavigationProvider } from "../../../navigation";
import { ChatInput, type ChatInputHandle } from "../chat-input";
import { ChatMessageList } from "../chat-message-list";
import { useChatFocusRedirect } from "../use-chat-focus-redirect";
import { ChatStageContext, type ChatStage } from "./chat-stage-context";
import type { ChoiceOffer } from "./choice-offer";

// jsdom has no viewport to virtualize against.
vi.mock("../chat-virtual-list", () => ({
  ChatVirtualList: ({ data, itemContent }: { data: { key: string }[]; itemContent: (i: number, item: unknown) => ReactElement }) => (
    <div>{data.map((item, i) => <div key={item.key}>{itemContent(i, item)}</div>)}</div>
  ),
}));

const resources = { en: { common: enCommon, chat: enChat, editor: enEditor, issues: enIssues } };
const question: ChatMessage = {
  id: "assistant-1",
  chat_session_id: "session",
  role: "assistant",
  content: "Which one?",
  task_id: null,
  created_at: "2026-01-01T00:00:00Z",
  quick_actions: ["Red", "Blue"].map((label) => ({ label, prompt: label, choice: true })),
};

const onSend = vi.fn<(content: string) => boolean>();
const onPick = vi.fn();
const input = createRef<ChatInputHandle>();

function Conversation() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState<number | null>(null);
  const offerRef = useRef<ChoiceOffer | null>(null);
  const stage: ChatStage = {
    sessionId: "session",
    projectId: null,
    typed,
    setTyped,
    offerRef,
    insertIntoDraft: () => {},
    say: null,
  };
  useChatFocusRedirect({ active: true, canType: true, allowBodyTarget: true, containerRef: stageRef, inputRef: input, canStop: false, onStop: () => {} });
  return (
    <ChatStageContext value={stage}>
      <div ref={stageRef}>
        <ChatMessageList messages={[question]} pendingTask={null} availability="online" onQuickAction={onPick} />
        <ChatInput ref={input} agentName="Ada" onSend={onSend as never} />
      </div>
    </ChatStageContext>
  );
}

beforeEach(() => {
  onSend.mockReset().mockReturnValue(true);
  onPick.mockReset();
  const values = new Map<string, string>();
  const storage: StorageAdapter = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
  const client = new ApiClient("");
  setApiInstance(client);
  registerAuthStore(createAuthStore({ api: client, storage, cookieAuth: true }));
  registerChatStore(createChatStore({ storage }));
  useChatStore.setState({ activeSessionId: "session", selectedAgentId: "agent" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mount() {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider locale="en" resources={resources}>
        <NavigationProvider value={{ push: vi.fn(), pathname: "/ws/chat" } as never}>
          <Conversation />
        </NavigationProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: "Red" });
  const box = await waitFor(() => view.container.querySelector<HTMLElement>(".ProseMirror")!);
  return { box };
}

/** Types in the message box and waits for the draft to catch up. */
async function type(text: string, whole = text) {
  act(() => input.current!.focusAndInsertText(text));
  await waitFor(() => expect(useChatStore.getState().inputDrafts.session).toBe(whole));
}
const enter = (box: HTMLElement) => fireEvent.keyDown(box, { key: "Enter", code: "Enter" });
const chip = (name: string) => screen.getByRole("button", { name });
const status = () => screen.getByRole("status", { name: "" });

describe("answering a choice by its digit", () => {
  it("marks the choice and posts nothing until Enter", async () => {
    const { box } = await mount();
    await type("1");

    await waitFor(() => expect(chip("Red")).toHaveAttribute("data-marked", "true"));
    expect(chip("Blue")).not.toHaveAttribute("data-marked");
    expect(status()).toHaveTextContent("Press Enter to answer with choice 1: Red");
    expect(onPick).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();

    enter(box);
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ prompt: "Red" })));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(box).toHaveTextContent(""));
  });

  it("is an ordinary message once anything else is typed", async () => {
    const { box } = await mount();
    await type("1");
    await waitFor(() => expect(chip("Red")).toHaveAttribute("data-marked"));
    await type(". yes", "1. yes");

    await waitFor(() => expect(chip("Red")).not.toHaveAttribute("data-marked"));
    expect(status()).toBeEmptyDOMElement();
    enter(box);
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    expect(onSend.mock.calls[0]![0]).toBe("1. yes");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("changes nothing while an input method composes", async () => {
    const { box } = await mount();
    await type("1");
    await waitFor(() => expect(chip("Red")).toHaveAttribute("data-marked"));

    fireEvent.compositionStart(box);
    fireEvent.keyDown(box, { key: "Enter", code: "Enter", isComposing: true });

    expect(onPick).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveTextContent("1");
    expect(chip("Red")).toHaveAttribute("data-marked");
  });

  it("types the digit pressed outside any field into the box, and posts nothing", async () => {
    const { box } = await mount();
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: "2" });

    await waitFor(() => expect(chip("Blue")).toHaveAttribute("data-marked"));
    expect(box).toHaveTextContent("2");
    expect(onPick).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("leaves a digit that names no choice as a message", async () => {
    const { box } = await mount();
    await type("7");
    enter(box);
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    expect(onSend.mock.calls[0]![0]).toBe("7");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("does not answer with a choice scrolled out of sight", async () => {
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private report: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() { this.report([{ isIntersecting: false }]); }
      unobserve() {}
      disconnect() {}
    });
    const { box } = await mount();
    await type("1");
    expect(chip("Red")).not.toHaveAttribute("data-marked");
    enter(box);
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    expect(onPick).not.toHaveBeenCalled();
  });

  it("still posts at once on a click", async () => {
    await mount();
    fireEvent.click(chip("Blue"));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ prompt: "Blue" })));
  });
});
