import { use } from "react";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { Agent } from "@multica/core/types";
import { ImageReplyContext } from "../../editor/image-reply";
import { ChatConversationBody } from "./chat-conversation-body";
import { I18nProvider } from "@multica/core/i18n/react";
import enChat from "../../locales/en/chat.json";
import type { ChatConversation } from "./use-chat-conversation";

const captured = vi.hoisted(() => ({
  chatInputProps: null as Record<string, unknown> | null,
  chatMessageListProps: null as Record<string, unknown> | null,
  imageReplyAgent: null as string | null,
}));

vi.mock("@multica/core/chat/mutations", () => ({
  useRegenerateChatQuickActions: () => ({ mutateAsync: vi.fn() }),
  useRetryChatWakeup: () => ({ mutateAsync: vi.fn() }),
  useSetChatSessionModel: () => ({ mutateAsync: storeModel }),
}));
const storeModel = vi.hoisted(() => vi.fn(async () => {}));
const chosen = vi.hoisted(() => ({ current: { override: null as null | { runtime_id: string }, runtimes: [] as { id: string; name: string; status: string }[] } }));
vi.mock("./model-panel/use-discussion-model", () => ({ useDiscussionModel: () => chosen.current }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("./model-panel/choices", () => ({ machineLabels: () => new Map([["laptop", "Laptop"]]) }));
vi.mock("@multica/core/chat/use-quick-actions-pending-timeout", () => ({
  useQuickActionsPendingTimeout: () => {},
}));
vi.mock("./use-quick-actions-failure-toast", () => ({
  useQuickActionsFailureToast: () => {},
}));
vi.mock("./use-chat-annotations", () => ({
  useChatAnnotationsFromPages: ({ enabled }: { enabled: boolean }) => ({
    draftKey: "chat:sess-1",
    enabled,
    composer: { render: () => null },
    editAnnotation: vi.fn(),
    cardRef: { current: null },
    captureProps: {},
    popup: null,
    revealSourceRef: { current: null },
  }),
}));
vi.mock("./chat-message-list", () => ({
  ChatMessageList: (props: Record<string, unknown>) => {
    captured.chatMessageListProps = props;
    const reply = use(ImageReplyContext);
    captured.imageReplyAgent = reply && "agent" in reply ? reply.agent : null;
    return <div data-testid="message-list" />;
  },
  ChatMessageSkeleton: () => <div data-testid="skeleton" />,
}));
vi.mock("./chat-window-messages", () => ({
  ChatWindowMessages: ({ children }: { children?: React.ReactNode }) => {
    const reply = use(ImageReplyContext);
    captured.imageReplyAgent = reply && "agent" in reply ? reply.agent : null;
    return <div data-testid="window-messages">{children}</div>;
  },
}));
vi.mock("./chat-input", () => ({
  ChatInput: (props: Record<string, unknown>) => {
    captured.chatInputProps = props;
    return <div data-testid="chat-input" />;
  },
}));
vi.mock("./agent-access-revoked-banner", () => ({
  AgentAccessRevokedBanner: ({ agentName }: { agentName?: string }) => (
    <div data-testid="banner-revoked">{agentName}</div>
  ),
}));
vi.mock("./no-agent-banner", () => ({
  NoAgentBanner: () => <div data-testid="banner-no-agent" />,
}));
vi.mock("./archived-agent-banner", () => ({
  ArchivedAgentBanner: () => <div data-testid="banner-archived" />,
}));
vi.mock("./runtime-required-banner", () => ({
  RuntimeRequiredBanner: () => <div data-testid="banner-runtime" />,
}));
vi.mock("./offline-banner", () => ({
  OfflineBanner: () => <div data-testid="banner-offline" />,
}));
vi.mock("../../common/app-requests", () => ({
  ChatAppRequests: ({ sessionId }: { sessionId: string | null }) => (
    <div data-testid="app-requests" data-session-id={sessionId ?? ""} />
  ),
}));

function makeConversation(overrides: Partial<ChatConversation> = {}): ChatConversation {
  const agent = {
    id: "agent-1",
    name: "Lambda",
    runtime_id: "rt-1",
  } as unknown as Agent;
  return {
    wsId: "ws-1",
    user: { id: "user-1" },
    sessionId: "sess-1",
    agent,
    isActive: true,
    isReadOnly: false,
    noAgent: false,
    isAgentArchived: false,
    isAgentAccessRevoked: false,
    isAgentRuntimeBound: true,
    isAgentRuntimeRequired: false,
    availability: "online",
    statusBannerKind: null,
    slashSkills: [],
    canSend: true,
    inputDisabled: false,
    inputNoAgent: false,
    uploadEnabled: true,
    messages: [],
    visibleMessages: [],
    pendingTask: undefined,
    pendingTaskLoading: false,
    pendingTaskId: null,
    isRunning: false,
    canStopInFlightSend: false,
    allowSubmitWhileRunning: false,
    canSteerWhileRunning: undefined,
    hasOrderedFollowUps: false,
    showSkeleton: false,
    hasMessages: true,
    hasOlderMessages: false,
    isFetchingOlderMessages: false,
    fetchOlderMessages: vi.fn(),
    wakeups: [],
    inputRef: { current: null },
    queuedTasks: [],
    displayQueuedTasks: [],
    isRestoringQueuedEdit: false,
    restoreDraftRequest: null,
    restoreDeferredMessage: undefined,
    handleRestoreDraftApplied: vi.fn(),
    draftKeyOverride: undefined,
    editorKeyOverride: undefined,
    focusInputRequest: 0,
    requestInputFocus: vi.fn(),
    conversationStarterRequest: null,
    handleConversationStarterApplied: vi.fn(),
    sendConversationStarter: vi.fn(),
    draftInsertRequest: null,
    handleDraftInsertApplied: vi.fn(),
    insertIntoDraft: vi.fn(),
    handleSend: vi.fn(async () => true),
    handleStop: vi.fn(),
    cancelChatTask: vi.fn(),
    handleSendQueuedTaskNow: vi.fn(),
    handleEditQueuedTask: vi.fn(),
    handleUpdateQueuedTask: vi.fn(async () => true),
    handleMoveQueuedTask: vi.fn(),
    handleRemoveQueuedTask: vi.fn(),
    handleClearQueuedTasks: vi.fn(),
    ...overrides,
  } as ChatConversation;
}

function renderStage(
  conversation: ChatConversation,
  props: Partial<Parameters<typeof ChatConversationBody>[0]> = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider locale="en" resources={{ en: { chat: enChat } }}>
      <QueryClientProvider client={qc}>
        <ChatConversationBody
          conversation={conversation}
          emptyState={<div data-testid="empty-state" />}
          {...props}
        />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("ChatConversationBody", () => {
  it("does not show a conversation it could not read as an empty one", () => {
    const refetchMessages = vi.fn();
    renderStage(makeConversation({
      hasMessages: false,
      messagesFailed: true,
      refetchMessages,
    } as unknown as Partial<ChatConversation>));
    expect(screen.queryByTestId("empty-state")).not.toBeInTheDocument();
    screen.getByRole("alert").querySelector("button")!.click();
    expect(refetchMessages).toHaveBeenCalledOnce();
  });

  it("says at the box that the chosen machine is off, with the way back", () => {
    chosen.current = { override: { runtime_id: "laptop" }, runtimes: [{ id: "laptop", name: "Claude", status: "offline" }] };
    renderStage(makeConversation({ sessionId: "sess-1" }));
    expect(screen.getByText("Laptop is offline. Messages wait until it is back.")).toBeInTheDocument();
    expect(captured.chatMessageListProps?.statusPillLabelOverrides).toEqual({ waiting: "Waiting for Laptop to come back" });
    screen.getByRole("button", { name: enChat.model_menu.revert }).click();
    expect(storeModel).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "sess-1", override: null }));
    chosen.current = { override: null, runtimes: [] };
  });

  it("provides ImageReplyContext, annotations, and MUL-11727 queue props to the shared stage", () => {
    captured.imageReplyAgent = null;
    const conv = makeConversation({
      hasOrderedFollowUps: true,
      isRestoringQueuedEdit: true,
      restoreDeferredMessage: "waiting",
      draftKeyOverride: "project-workbench:p1",
    });
    renderStage(conv);

    expect(screen.getByTestId("message-list")).toBeInTheDocument();
    expect(screen.getByTestId("app-requests")).toHaveAttribute("data-session-id", "sess-1");
    expect(captured.imageReplyAgent).toBe("Lambda");
    expect(captured.chatMessageListProps?.annotations).toBeTruthy();
    expect((captured.chatMessageListProps?.queue as Record<string, unknown> | undefined)?.restoring).toBe(true);
    expect(captured.chatInputProps?.hasOrderedFollowUps).toBe(true);
    expect(captured.chatInputProps?.restoreDeferredMessage).toBe("waiting");
    expect(captured.chatInputProps?.draftKeyOverride).toBe("project-workbench:p1");
    expect(captured.chatInputProps?.chatSessionId).toBe("sess-1");
    expect(captured.chatInputProps?.annotations).toBeTruthy();
  });

  it("renders access_revoked banner and disables ImageReplyContext and queue send-now", () => {
    captured.imageReplyAgent = null;
    const conv = makeConversation({
      isAgentAccessRevoked: true,
      canSend: false,
      inputDisabled: true,
      statusBannerKind: "access_revoked",
    });
    renderStage(conv);

    expect(screen.getByTestId("banner-revoked")).toHaveTextContent("Lambda");
    expect(captured.imageReplyAgent).toBeNull();
    expect((captured.chatMessageListProps?.queue as Record<string, unknown> | undefined)?.sendNowDisabled).toBe(true);
    expect(captured.chatInputProps?.agentAccessRevoked).toBe(true);
  });

  it("supports floating Chat unmountMessagesWhenInactive and enables ImageReplyContext while open", () => {
    captured.imageReplyAgent = null;
    const openConv = makeConversation({ isActive: true });
    renderStage(openConv, { unmountMessagesWhenInactive: true });
    expect(screen.getByTestId("window-messages")).toBeInTheDocument();
    expect(captured.imageReplyAgent).toBe("Lambda");

    captured.imageReplyAgent = null;
    const closedConv = makeConversation({ isActive: false });
    renderStage(closedConv, { unmountMessagesWhenInactive: true, inputHidden: true });
    expect(captured.imageReplyAgent).toBeNull();
    expect(captured.chatInputProps?.hidden).toBe(true);
  });
});
