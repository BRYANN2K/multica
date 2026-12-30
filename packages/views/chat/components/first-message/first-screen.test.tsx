// @vitest-environment jsdom

import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppearanceStore } from "@multica/core/appearance";
import { createChatStore, DRAFT_NEW_SESSION, registerChatStore, useChatStore } from "@multica/core/chat";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { I18nProvider } from "@multica/core/i18n/react";
import { projectKeys } from "@multica/core/projects/queries";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import enChat from "../../../locales/en/chat.json";
import enFirst from "../../../locales/en/first.json";
import enProjects from "../../../locales/en/projects.json";
import { ChatLookRows } from "../../../settings/components/chat-look-rows";
import { ChatConversationBody } from "../chat-conversation-body";
import type { ChatConversation } from "../use-chat-conversation";
import type { FirstSceneProps } from "./scene-props";

const composer = vi.hoisted(() => ({
  mounts: 0,
  send: null as null | ((content: string, ids: undefined, commit: () => void, attachments: []) => Promise<unknown>),
}));
const scene = vi.hoisted(() => ({ props: null as FirstSceneProps | null }));

vi.mock("../chat-input", () => ({
  ChatInput: ({ onSend }: { onSend: NonNullable<typeof composer.send> }) => {
    composer.send = onSend;
    useEffect(() => {
      composer.mounts += 1;
    }, []);
    return <div data-slot="chat-input-surface">composer</div>;
  },
}));
vi.mock("./scene", () => ({
  FirstScene: (props: FirstSceneProps) => {
    scene.props = props;
    return <div data-testid="scene" />;
  },
}));
vi.mock("../chat-message-list", () => ({
  ChatMessageList: () => <div data-testid="message-list" />,
  ChatMessageSkeleton: () => null,
}));
vi.mock("../../../common/soul-orb", () => ({
  SoulOrb: ({ name }: { name: string }) => <span data-testid="light">{name}</span>,
}));
vi.mock("../../../common/actor-avatar", () => ({
  ActorAvatar: ({ actorId }: { actorId: string }) => <span data-testid="picture">{actorId}</span>,
}));
vi.mock("../../../common/app-requests", () => ({ ChatAppRequests: () => null }));
vi.mock("../use-chat-annotations", () => ({
  useChatAnnotationsFromPages: () => ({ revealSourceRef: { current: null } }),
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/agents/use-agent-presence", () => ({
  useWorkspacePresenceMap: () => ({ byAgent: new Map([["a-2", { availability: "offline" }]]), loading: false }),
}));

const agent = (id: string, name: string, description: string) =>
  ({
    id,
    name,
    description,
    runtime_id: "rt-1",
    model: "",
    conversation_starters: [{ label: `Ask ${name}`, prompt: "Go" }],
  }) as unknown as Agent;
const ada = agent("a-1", "Ada", "Writes specs\nMore detail");
const kit = agent("a-2", "Kit", "Builds");
const onChooseAgent = vi.fn();
const sendConversationStarter = vi.fn();
const requestInputFocus = vi.fn();
let handleSend: () => Promise<boolean>;

function conversation(sent: boolean): ChatConversation {
  return {
    sessionId: null,
    agent: ada,
    isActive: true,
    canSend: true,
    inputDisabled: false,
    statusBannerKind: null,
    showSkeleton: false,
    hasMessages: sent,
    messages: [],
    visibleMessages: [],
    pendingTask: undefined,
    pendingTaskId: null,
    wakeups: [],
    displayQueuedTasks: [],
    inputRef: { current: null },
    focusInputRequest: 0,
    requestInputFocus,
    sendConversationStarter,
    handleSend: () => handleSend(),
    handleStop: vi.fn(),
  } as unknown as ChatConversation;
}

let qc: QueryClient;
const tree = (sent: boolean) => (
  <QueryClientProvider client={qc}>
    <I18nProvider locale="en" resources={{ en: { chat: enChat, first: enFirst, projects: enProjects } }}>
      <ChatConversationBody
        conversation={conversation(sent)}
        emptyState={<div>old empty state</div>}
        inputProjects={[]}
        onInputProjectChange={vi.fn()}
        firstScreen={{ agents: [ada, kit], onChooseAgent }}
      />
    </I18nProvider>
  </QueryClientProvider>
);

const phase = () => document.querySelector("[data-first]")?.getAttribute("data-first");
const trigger = () => screen.getByRole("button", { name: "Change agent: Ada" });
const send = async () => {
  let done: Promise<unknown> = Promise.resolve();
  await act(async () => {
    done = composer.send!("Hello", undefined, () => {}, []);
  });
  return done;
};

beforeEach(() => {
  vi.useFakeTimers();
  composer.mounts = 0;
  scene.props = null;
  handleSend = async () => true;
  registerChatStore(createChatStore({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }));
  useChatLookStore.setState({ firstScene: true, souls: true });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(agentListOptions("ws-1").queryKey, [ada, kit]);
  qc.setQueryData(runtimeListOptions("ws-1").queryKey, []);
  qc.setQueryData(projectKeys.list("ws-1"), []);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useAppearanceStore.setState({ reduceMotion: false });
  vi.clearAllMocks();
});

describe("first screen", () => {
  it("stands in for the empty state, with the agent's starters under the box", () => {
    render(tree(false));
    expect(screen.getByRole("heading", { name: "What are we working on?" })).toBeInTheDocument();
    expect(screen.queryByText("old empty state")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask Ada" }));
    expect(sendConversationStarter).toHaveBeenCalledWith("Go");
  });

  it("keeps the same composer while the first message leaves and lands", async () => {
    const view = render(tree(false));
    await send();
    view.rerender(tree(true));
    expect(phase()).toBe("leaving");
    expect(scene.props?.leaving).toBe(true);
    act(() => scene.props!.onArrived());
    expect(phase()).toBe("landing");
    act(() => vi.advanceTimersByTime(300));
    expect(phase()).toBe("off");
    expect(screen.queryByTestId("scene")).not.toBeInTheDocument();
    expect(screen.getByTestId("message-list")).toBeInTheDocument();
    expect(composer.mounts).toBe(1);
  });

  it("lands on its own within 1.6 s when the camera never arrives", async () => {
    const view = render(tree(false));
    await send();
    view.rerender(tree(true));
    act(() => vi.advanceTimersByTime(1300));
    act(() => vi.advanceTimersByTime(260));
    expect(phase()).toBe("off");
  });

  it("comes back with the same composer when the send is refused", async () => {
    let refuse: (accepted: boolean) => void = () => {};
    handleSend = () => new Promise<boolean>((resolve) => (refuse = resolve));
    const view = render(tree(false));
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = composer.send!("Hello", undefined, () => {}, []);
    });
    view.rerender(tree(true));
    expect(phase()).toBe("leaving");
    await act(async () => {
      refuse(false);
      await pending;
    });
    view.rerender(tree(false));
    expect(phase()).toBe("first");
    expect(screen.getByRole("heading", { name: "What are we working on?" })).toBeInTheDocument();
    expect(composer.mounts).toBe(1);
  });

  it("goes straight to the discussion with reduced motion", async () => {
    useAppearanceStore.setState({ reduceMotion: true });
    const view = render(tree(false));
    await send();
    view.rerender(tree(true));
    expect(phase()).toBe("off");
  });
});

describe("choosing the agent", () => {
  it("previews with the arrows, takes with Enter and keeps the draft", () => {
    useChatStore.getState().setInputDraft(DRAFT_NEW_SESSION, "half written");
    render(tree(false));
    fireEvent.click(trigger());
    const list = screen.getByRole("listbox", { name: "Agents" });
    expect(list).toHaveFocus();
    expect(screen.getByRole("option", { name: /Ada.*Writes specs$/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /Kit/ })).toHaveTextContent("Offline");

    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(scene.props).toMatchObject({ picking: true, soul: "Kit" });
    fireEvent.keyDown(list, { key: "Enter" });
    expect(onChooseAgent).toHaveBeenCalledWith(kit);
    expect(scene.props).toMatchObject({ picking: false });
    expect(useChatStore.getState().inputDrafts[DRAFT_NEW_SESSION]).toBe("half written");
    expect(composer.mounts).toBe(1);
  });

  it("closes on Escape and gives the focus back", () => {
    render(tree(false));
    fireEvent.click(trigger());
    fireEvent.keyDown(screen.getByRole("listbox", { name: "Agents" }), { key: "Escape" });
    act(() => vi.runOnlyPendingTimers());
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(trigger()).toHaveFocus();
    expect(scene.props).toMatchObject({ picking: false, soul: "Ada" });
  });

  it("closes on a click outside", () => {
    render(tree(false));
    fireEvent.click(trigger());
    fireEvent.pointerDown(document.body);
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
  });
});

describe("what the person turned off", () => {
  it("draws no place behind the first message", () => {
    useChatLookStore.setState({ firstScene: false });
    render(tree(false));
    expect(screen.queryByTestId("scene")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "What are we working on?" })).toBeInTheDocument();
  });

  it("brings the pictures back in place of the lights", () => {
    useChatLookStore.setState({ souls: false });
    render(tree(false));
    fireEvent.click(trigger());
    expect(screen.queryByTestId("light")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("picture").length).toBeGreaterThan(0);
  });

  it("is chosen by the two rows of the appearance settings", () => {
    vi.useRealTimers();
    render(
      <I18nProvider locale="en" resources={{ en: { first: enFirst } }}>
        <ChatLookRows />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("switch", { name: enFirst.scene_setting }));
    fireEvent.click(screen.getByRole("switch", { name: enFirst.souls_setting }));
    expect(useChatLookStore.getState()).toMatchObject({ firstScene: false, souls: false });
  });
});
