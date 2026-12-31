"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AlertCircle, ArrowLeft, Bot, History, MessageSquare, Plus } from "@multica/ui/icons";
import { toast } from "sonner";
import { useOptionalWS } from "@multica/core/realtime";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useIsCompact } from "@multica/ui/hooks/use-mobile";
import { cn } from "@multica/ui/lib/utils";
import { useReducedMotion } from "@multica/core/appearance";
import { useRequiredWorkspaceSlug, useWorkspacePaths } from "@multica/core/paths";
import { getCurrentSlug } from "@multica/core/platform";
import { DRAFT_NEW_SESSION, useChatStore } from "@multica/core/chat";
import type { Agent, ChatSession } from "@multica/core/types";
import { ActorAvatar } from "../common/actor-avatar";
import { CollectionPageState } from "../layout/collection-page";
import { CollapsedNavTrigger, PageHeader } from "../layout/page-header";
import { PanelHeader } from "../layout/panel-nav";
import { useAppShell, useListColumnCollapsed } from "../layout/app-shell-context";
import { ListColumn } from "../layout/list-column";
import { WindowTitleBarProvider, useWindowTitleBar } from "../platform/window-title-bar";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import { useWindowHost } from "../window/window-host";
import type { ChatMessageEnterTransition } from "./components/chat-message-list";
import { ChatConversationBody } from "./components/chat-conversation-body";
import { useReadProjectReply } from "../projects/components/project-chat-activity";
import { V1ChatFollowupStrip } from "./components/chat-automation-button";
import { ChatWakeupStrip } from "./components/chat-wakeups";
import { BotList } from "./components/bot-list/bot-list";
import { BotSearch } from "./components/bot-list/bot-search";
import { usePinFirstChat } from "./components/bot-list/use-pin-first-chat";
import { mainChatOf } from "./components/bot-list/bot-list-model";
import { CHAT_PAGE_COLUMN, ChatLookContext } from "./components/chat-look";
import { ChatSessionHeader } from "./components/chat-session-header";
import { EmptyState } from "./components/chat-empty-state";
import { BranchEmptyState, BranchOrigin } from "./components/chat-branch";
import { NewChatButton } from "./components/new-chat-button";
import { useChatController } from "./components/use-chat-controller";
import { useChatContextItems } from "./components/use-chat-context-items";
import { useComposerFocusRequest } from "./components/use-chat-input-focus";
import { useChatSessionPrefetch } from "./components/use-chat-session-prefetch";
import { useRegisterCommandBarContext } from "../search/register-context";
import { CollapsibleSlot } from "./components/collapsible-slot";
import { IssuePeekHost } from "../issues/components/issue-peek";
import { ChatPeekScope } from "./components/chat-peek-scope";
import { RunView } from "./components/run-view/run-view";

/** The discussion talked in most recently, archived ones aside. */
function lastTalked(sessions: ChatSession[]): ChatSession | undefined {
  const at = (s: ChatSession) => new Date(s.last_message?.created_at ?? s.updated_at).getTime() || 0;
  return sessions
    .filter((s) => s.status !== "archived")
    .reduce<ChatSession | undefined>((best, s) => (best && at(best) >= at(s) ? best : s), undefined);
}

/**
 * Chat tab — the first-class two-pane surface (thread list on the left,
 * conversation on the right), mirroring the Inbox page layout. Shares
 * workspace chat navigation with the floating overlay via `useChatController`
 * and shares the single-conversation engine & stage via `ChatConversationBody`.
 *
 * Selection is URL-addressable via `?session=<id>` so a thread can be
 * deep-linked, opened from a notification, and survive refresh. `?agent=<id>`
 * is the complementary one-shot deep link for a NEW chat. `?run=<issue>&by=<agent>`
 * shows the run an agent has on a card in place of a chat.
 */
export function ChatPage() {
  const { t } = useT("chat");
  const { t: tIssues } = useT("issues");
  const { t: tAgents } = useT("agents");
  const {
    pathname,
    searchParams,
    push,
    replace,
    pushWithReturnPath,
    backToReturnPath,
    returnEntryPath,
    replaceReturnEntry,
  } = useNavigation();
  const workspaceSlug = useRequiredWorkspaceSlug();
  const wsPaths = useWorkspacePaths();
  // App Router can retain this page after navigation. Once the URL belongs
  // to another route, this instance must stop reconciling shared chat state.
  // Also check the live workspace mirror in each effect: the incoming layout
  // can rehydrate the store before this page observes the destination URL.
  const isCurrentChatRoute = pathname === wsPaths.chat();
  // In the full window the chats are listed in its left column: the page then
  // shows the conversation alone, at every width.
  const hosted = useWindowHost() !== null;
  const isCompact = useIsCompact() && !hosted;

  const isSurfaceActive = isCurrentChatRoute && getCurrentSlug() === workspaceSlug;
  const pinFirstChat = usePinFirstChat();
  const c = useChatController({
    isActive: isSurfaceActive,
    onSessionCreated: pinFirstChat,
    // A link to a deleted discussion says so, not the bare "pick one" screen.
    onSessionGone: (id) => {
      if (id === urlSession) toast(t(($) => $.page.deleted_elsewhere), { id: `gone-${id}` });
    },
  });
  const prefetchSession = useChatSessionPrefetch({
    wsId: c.wsId,
    sessions: c.sessions,
    activeSessionId: c.activeSessionId,
    isActive: isSurfaceActive,
  });
  const contextItems = useChatContextItems(c.wsId, isSurfaceActive);
  // A switch to a chat (this page's list, the command palette, the sidebar's
  // Chat peek) leaves a composer focus request for this page; it is taken
  // once the chat shows here with its draft loaded. A page load, a reload,
  // Back/Forward or a `?session=` link leaves none.
  const composerFocus = useComposerFocusRequest({
    surface: "page",
    isActive: isSurfaceActive,
    sessionId: c.activeSessionId,
    ready: !!c.currentSession && c.agentsSettled,
    disabled: c.conversation.inputDisabled,
  });
  const reduceMotion = useReducedMotion();
  const urlSession = searchParams.get("session") || null;
  const urlAgent = searchParams.get("agent") || null;
  const urlNew = searchParams.get("new") === "1";
  const urlRun = searchParams.get("run") || null;
  const urlRunAgent = searchParams.get("by") || null;
  // The home of the full window: nothing sent yet. Unlike `?new=1` it stays in
  // the address until the first message gives the chat a session.
  const urlHome = searchParams.get("home") === "1" && !urlSession;
  const emptyChatPath = () => (urlHome ? `${wsPaths.chat()}?home=1` : wsPaths.chat());
  const pendingListSelection = useRef<ChatSession | null>(null);
  // Back or Forward just landed on the bare list entry.
  const steppedToList = useRef(false);

  // "Composing a brand-new chat" — the user hit ⊕ but hasn't sent yet, so no
  // session exists. At compact widths this decides list-vs-conversation; on desktop the
  // conversation pane is always mounted so it only needs to reset itself once a
  // real session takes over.
  const [composingNew, setComposingNew] = useState(false);
  useEffect(() => {
    if (useChatStore.getState().activeSessionId) setComposingNew(false);
  }, [c.activeSessionId]);

  const v1Enabled = useAppShell()?.v1Enabled ?? false;
  // Chat is opened from many places (sidebar, shortcuts, command bar, desktop
  // menu). They all link to the bare page, which returns to the chat this
  // window had open last. At compact widths outside 1.0 the bare page is the list.
  const resumesLastChat =
    (v1Enabled || !isCompact) && !urlSession && !urlAgent && !urlNew && !urlRun && !urlHome;

  // URL → store: deep link, refresh, notification click, back/forward.
  useEffect(() => {
    if (!isCurrentChatRoute || getCurrentSlug() !== workspaceSlug) {
      pendingListSelection.current = null;
      steppedToList.current = false;
      return;
    }
    const selection = pendingListSelection.current;
    pendingListSelection.current = null;
    // At compact widths the bare entry is the list, so stepping back to it
    // shows the list instead of returning to the chat the user just left.
    const steppedBack = isCompact && steppedToList.current;
    steppedToList.current = false;
    if (selection && selection.id === urlSession) {
      c.handleSelectSession(selection);
      return;
    }
    if (resumesLastChat && !steppedBack) return;
    if (urlSession !== useChatStore.getState().activeSessionId) {
      c.setActiveSession(urlSession);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reconcile URL/route changes, not store updates
  }, [isCurrentChatRoute, workspaceSlug, urlSession, urlHome]);

  // store → URL: thread selection, "new chat", sessions created by sending, and
  // the last chat when a bare link resumes it.
  useEffect(() => {
    if (!isCurrentChatRoute || getCurrentSlug() !== workspaceSlug) return;
    const live = useChatStore.getState().activeSessionId;
    const current = searchParams.get("session") || null;
    if (live !== current) {
      const base = wsPaths.chat();
      // A new chat started inside a conversation takes over its entry, which
      // keeps the way back to the list.
      if (!live && composingNew && replaceReturnEntry?.(base)) return;
      // Leaving a conversation opened from the compact list (archive, delete)
      // returns to the list's own entry instead of overwriting the
      // conversation entry with a second copy of the list. The session is
      // still listed when the user leaves it; a session missing from the list
      // was cleared as dangling (e.g. Forward to a deleted chat), and its URL
      // is normalized in place so Forward does not bounce back.
      if (
        !live &&
        current &&
        c.sessions.some((s) => s.id === current) &&
        backToReturnPath?.(base)
      ) {
        return;
      }
      const next = live ? `${base}?session=${live}` : base;
      // Switching conversations, or a new chat getting its session on first
      // send, keeps the entry's way back to the list.
      if (live && replaceReturnEntry?.(next)) return;
      replace(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchParams is a fresh object per render; urlSession tracks what matters
  }, [isCurrentChatRoute, workspaceSlug, c.activeSessionId, urlSession]);

  // With nothing open to return to, arriving on the bare page opens the
  // discussion talked in last; with none, the composer is there. A new chat
  // that was asked for is left alone.
  const arriving = useRef(true);
  const seenNewChatRequest = useRef(useChatStore.getState().newChatRequest);
  useEffect(() => {
    if (!isSurfaceActive || urlHome) {
      arriving.current = true;
      return;
    }
    const state = useChatStore.getState();
    const askedForNew = state.newChatRequest !== seenNewChatRequest.current;
    seenNewChatRequest.current = state.newChatRequest;
    if (askedForNew || composingNew || urlSession || urlAgent || urlNew || urlRun) {
      arriving.current = false;
      return;
    }
    if (!arriving.current || !resumesLastChat || !c.sessionsLoaded) return;
    arriving.current = false;
    if (state.activeSessionId) return;
    const last = lastTalked(c.sessions);
    if (last) c.setActiveSession(last.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- decided once per arrival, not on list updates
  }, [isSurfaceActive, resumesLastChat, composingNew, urlSession, urlAgent, urlNew, urlRun, urlHome, c.sessionsLoaded]);

  // Home proposes the default agent of the settings, once per visit; picking
  // another one there still holds until the person leaves.
  useEffect(() => {
    if (!urlHome) return;
    const { quickChatAgentId, setSelectedAgentId } = useChatStore.getState();
    if (quickChatAgentId) setSelectedAgentId(quickChatAgentId);
  }, [urlHome, c.wsId]);

  // A new chat has no URL of its own, so at compact widths its history entry
  // repeats the list's URL, marked as pushed from the list. Back closes the
  // draft and Forward reopens it; landing on that entry (reload, returning to
  // Chat) reopens it too.
  const chatPath = wsPaths.chat();
  useEffect(() => {
    if (!isSurfaceActive || !isCompact || !returnEntryPath) return;
    if (returnEntryPath(chatPath) === chatPath) setComposingNew(true);
    const syncDraftEntry = () => setComposingNew(returnEntryPath(chatPath) === chatPath);
    window.addEventListener("popstate", syncDraftEntry);
    return () => window.removeEventListener("popstate", syncDraftEntry);
  }, [isSurfaceActive, isCompact, returnEntryPath, chatPath]);

  // Browser Back can undo the list push before React observes its URL, so
  // urlSession never changes and the effect above never consumes the pending
  // selection. Drop it on any traversal so later rows stay selectable.
  useEffect(() => {
    const onTraversal = () => {
      pendingListSelection.current = null;
      steppedToList.current =
        window.location.pathname === chatPath &&
        !new URLSearchParams(window.location.search).has("session");
    };
    window.addEventListener("popstate", onTraversal);
    return () => window.removeEventListener("popstate", onTraversal);
  }, [chatPath]);

  const listCollapsed = useListColumnCollapsed();
  // Under Multica 1.0 the shell's toggle folds the outer sidebar, so the thread
  // list has a toggle of its own.
  const [v1HistoryOpen, setV1HistoryOpen] = useState(true);
  const effectiveListCollapsed = v1Enabled ? !v1HistoryOpen : listCollapsed;
  const outerTitleBar = useWindowTitleBar();
  const detailTitleBar = useMemo(
    () => (outerTitleBar ? { leadingInset: null } : null),
    [outerTitleBar],
  );

  const consumedAgentIntent = useRef<string | null>(null);
  // The open chat was deleted from somewhere else: say so, and open the one next
  // to it. Deleted here, it has left the list before the event comes.
  const ws = useOptionalWS();
  const latest = useRef({ c, isSurfaceActive });
  latest.current = { c, isSurfaceActive };
  useEffect(
    () =>
      ws?.subscribe("chat:session_deleted", (payload) => {
        const { c: chat, isSurfaceActive: seen } = latest.current;
        const id = (payload as { chat_session_id?: string }).chat_session_id;
        const open = chat.sessions.find((session) => session.id === id);
        if (!seen || !open || chat.activeSessionId !== id) return;
        toast(t(($) => $.page.deleted_elsewhere));
        chat.advanceSelectionAfterArchive(open);
      }),
    [ws, t],
  );

  const supersedeAgentIntent = () => {
    if (urlAgent) consumedAgentIntent.current = urlAgent;
  };

  const [sessionTransition, setSessionTransition] = useState<{
    sessionId: string | null;
    direction: ChatMessageEnterTransition;
  } | null>(null);
  const [prevActiveSessionId, setPrevActiveSessionId] = useState<string | null>(
    c.activeSessionId,
  );
  if (c.activeSessionId !== prevActiveSessionId) {
    setPrevActiveSessionId(c.activeSessionId);
    if (
      prevActiveSessionId !== null &&
      c.activeSessionId !== null &&
      sessionTransition?.sessionId !== c.activeSessionId
    ) {
      setSessionTransition({ sessionId: c.activeSessionId, direction: "fade" });
    }
  }
  const activeTransition: ChatMessageEnterTransition | null =
    sessionTransition?.sessionId === c.activeSessionId
      ? sessionTransition.direction
      : null;

  const handleSelect = (session: ChatSession) => {
    if (pendingListSelection.current) return;
    supersedeAgentIntent();
    if (session.id !== c.activeSessionId) {
      setSessionTransition({ sessionId: session.id, direction: "fade" });
    }
    setComposingNew(false);
    if (
      isSurfaceActive &&
      isCompact &&
      pushWithReturnPath &&
      !c.activeSessionId &&
      !urlSession &&
      !urlAgent
    ) {
      // Let the URL commit before showing the conversation's Back button.
      pendingListSelection.current = session;
      pushWithReturnPath(`${wsPaths.chat()}?session=${session.id}`);
      return;
    }
    c.handleSelectSession(session);
  };

  const handleArchive = (session: ChatSession) => {
    supersedeAgentIntent();
    if (session.id === c.activeSessionId) {
      if (isCompact) {
        setSessionTransition(null);
        c.setActiveSession(null);
        setComposingNew(false);
      } else {
        const result = c.advanceSelectionAfterArchive(session);
        if (result?.moved) {
          setSessionTransition({
            sessionId: result.targetSessionId,
            direction: result.direction ?? "fade",
          });
        }
      }
    }
    c.archiveSession(session.id);
  };

  const startNewChat = (agent: Agent | null) => {
    supersedeAgentIntent();
    setSessionTransition(null);
    if (urlRun) replace(wsPaths.chat());
    if (agent) c.handleStartNewChat(agent);
    else c.handleNewChat();
    setComposingNew(true);
  };

  // The first screen's choice of agent: the new chat keeps its draft and project.
  const chooseAgent = (agent: Agent) => {
    supersedeAgentIntent();
    setSessionTransition(null);
    if (c.activeSessionId) {
      const { inputDrafts, setInputDraft } = useChatStore.getState();
      const draft = inputDrafts[c.activeSessionId];
      if (draft && !inputDrafts[DRAFT_NEW_SESSION]) setInputDraft(DRAFT_NEW_SESSION, draft);
    }
    c.handleSelectAgent(agent);
    setComposingNew(true);
  };

  // ⊕ in the list header. At compact widths the draft replaces the list, so it
  // gets a history entry of its own and Back returns to the list.
  const startNewChatFromList = (agent: Agent | null) => {
    const opensOverList =
      isSurfaceActive && isCompact && !c.activeSessionId && !urlSession && !urlAgent && !composingNew;
    startNewChat(agent);
    if (opensOverList) pushWithReturnPath?.(chatPath);
  };

  const changeProjectContext = (projectId: string | null) => {
    if (projectId === c.activeProjectId) return;
    c.handleProjectChange(projectId);
    if (!c.currentSession || projectId !== null) setComposingNew(true);
  };

  const commandBarHandlersRef = useRef({ handleArchive, changeProjectContext });
  useEffect(() => {
    commandBarHandlersRef.current = { handleArchive, changeProjectContext };
  });
  // A project's own discussion, opened by its address: none of the actions of a
  // discussion of one's own apply to it.
  const projectChat = c.currentSession?.is_project_main ? c.currentSession : null;
  const projectPane = useReadProjectReply(c.wsId, projectChat?.id ?? "", isSurfaceActive);
  const commandBarSession = projectChat ? null : (c.currentSession ?? null);
  useRegisterCommandBarContext(
    useMemo(
      () =>
        commandBarSession
          ? {
              kind: "chat",
              session: commandBarSession,
              archive: (session: ChatSession) => commandBarHandlersRef.current.handleArchive(session),
              changeProject: (projectId: string | null) =>
                commandBarHandlersRef.current.changeProjectContext(projectId),
            }
          : null,
      [commandBarSession],
    ),
  );

  // URL → new chat: `?new=1` one-shot deep link (used by shortcuts, command
  // palette, and desktop menus under Multica 1.0 to land straight in the composer).
  useEffect(() => {
    if (!isCurrentChatRoute || getCurrentSlug() !== workspaceSlug) return;
    if (!urlNew) return;
    startNewChat(null);
    replace(emptyChatPath());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- consume the one-shot ?new=1 intent once per URL change
  }, [isCurrentChatRoute, workspaceSlug, urlNew]);

  // URL → new chat: `?agent=<id>` one-shot deep link.
  useEffect(() => {
    if (!isCurrentChatRoute || getCurrentSlug() !== workspaceSlug) return;
    if (!urlAgent) {
      consumedAgentIntent.current = null;
      return;
    }
    if (consumedAgentIntent.current === urlAgent) return;
    const agent = c.availableAgents.find((a) => a.id === urlAgent);
    if (agent) {
      consumedAgentIntent.current = urlAgent;
      startNewChat(agent);
      replace(emptyChatPath());
      return;
    }
    if (c.agentsSettled) {
      consumedAgentIntent.current = urlAgent;
      toast.error(t(($) => $.page.agent_link_no_access));
      replace(emptyChatPath());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- consume when the URL param or the resolving agent list changes
  }, [isCurrentChatRoute, workspaceSlug, urlAgent, c.availableAgents, c.agentsSettled]);

  const newChatButton = (
    <NewChatButton
      agents={c.availableAgents}
      userId={c.user?.id}
      onStart={startNewChatFromList}
      side="bottom"
    />
  );

  // Agents that could not be read are said so, over a conversation too: its box
  // would call it archived. It is not "no agent".
  const agentsUnread = c.agentsFailed && !urlRun;
  const noAgentPage = c.sessions.length === 0 && (agentsUnread || c.noAgent);
  const [botSearch, setBotSearch] = useState("");
  const listHeader = (
    <PanelHeader
      as="h1"
      title={<span className="sr-only">{t(($) => $.page.title)}</span>}
      leading={<CollapsedNavTrigger />}
      meta={noAgentPage ? null : <BotSearch value={botSearch} onChange={setBotSearch} />}
    >
      {newChatButton}
    </PanelHeader>
  );

  const listBody = (
    <div className="min-h-0 flex-1 px-2 py-1">
      <BotList
        wsId={c.wsId}
        search={botSearch}
        agents={c.availableAgents}
        allAgents={c.agents}
        sessions={c.sessions}
        activeSessionId={c.activeSessionId}
        composingAgentId={
          composingNew && !c.activeSessionId && !urlRun ? (c.activeAgent?.id ?? null) : null
        }
        onSelectSession={handleSelect}
        onStartChat={startNewChat}
        onArchive={handleArchive}
        onPrefetchSession={prefetchSession}
        scrollRestoration
      />
    </div>
  );

  const compactConversation = isCompact && (!!c.activeSessionId || composingNew || !!urlRun);
  const noAgentState = agentsUnread ? (
    <CollectionPageState
      role="alert"
      tone="destructive"
      icon={AlertCircle}
      title={tAgents(($) => $.page.list_load_failed)}
      actions={
        <Button type="button" variant="outline" size="sm" onClick={c.retryAgents}>
          {tAgents(($) => $.page.try_again)}
        </Button>
      }
    />
  ) : (
    <CollectionPageState
      icon={Bot}
      title={t(($) => $.page.no_agent_title)}
      description={t(($) => $.page.no_agent_description)}
      actions={
        <Button size="sm" onClick={() => push(wsPaths.newAgent())}>
          <Plus aria-hidden="true" />
          {t(($) => $.page.no_agent_action)}
        </Button>
      }
    />
  );
  const backToList = () => {
    setSessionTransition(null);
    setComposingNew(false);
    if (urlRun) {
      c.setActiveSession(null);
      replace(wsPaths.chat());
      return;
    }
    // A conversation or new chat pushed over the list steps back to the list's
    // own entry; anything else clears in place.
    if (!backToReturnPath?.(chatPath)) c.setActiveSession(null);
  };

  const hasActiveWakeup =
    !!c.activeSessionId && c.wakeups.some((w) => w.status === "active");
  const emptyEnterClass =
    activeTransition && !reduceMotion
      ? activeTransition === "next"
        ? "animate-chat-enter-next"
        : activeTransition === "prev"
          ? "animate-chat-enter-prev"
          : "animate-chat-enter-fade"
      : undefined;

  const v1HistoryToggle = v1Enabled && !hosted ? (
    <IconButton
      label={t(($) => $.page.title)}
      tooltipSide="bottom"
      aria-expanded={v1HistoryOpen}
      data-slot="v1-chat-history-toggle"
      variant={v1HistoryOpen ? "secondary" : "ghost"}
      className="text-muted-foreground"
      onClick={() => setV1HistoryOpen((open) => !open)}
    >
      <History className="h-4 w-4" />
    </IconButton>
  ) : null;

  const headerLeading =
    compactConversation ? (
      <IconButton
        label={t(($) => $.page.title)}
        tooltipSide="bottom"
        className="text-muted-foreground"
        onClick={backToList}
      >
        <ArrowLeft />
      </IconButton>
    ) : v1Enabled && !hosted ? (
      <div className="flex items-center gap-1">
        {effectiveListCollapsed ? <CollapsedNavTrigger /> : null}
        {v1HistoryToggle}
      </div>
    ) : effectiveListCollapsed ? (
      <CollapsedNavTrigger />
    ) : undefined;

  const conversation = (
    <ChatLookContext value="page">
    <div ref={projectPane as RefObject<HTMLDivElement | null>} className={cn("flex flex-1 flex-col min-h-0 @container", CHAT_PAGE_COLUMN)}>
      {c.currentSession ? (
        <ChatSessionHeader
          leading={headerLeading}
          session={c.currentSession}
          agentLoading={c.agentsLoading}
          agent={c.activeAgent}
          isMain={mainChatOf(c.sessions, c.currentSession.agent_id)?.id === c.currentSession.id}
          messages={c.messages}
          onArchive={handleArchive}
          working={Boolean(c.conversation.isRunning)}
          projectName={c.projectName}
        />
      ) : !isCompact && !effectiveListCollapsed && c.activeSessionId ? (
        // Keep the 48px header band reserved while the active session row
        // resolves from the sessions query so the message area never drops
        // down when metadata lands.
        <PageHeader leading={false} className="bg-background">
          {null}
        </PageHeader>
      ) : null}

      <ChatConversationBody
        conversation={c.conversation}
        enterTransition={activeTransition}
        allowBodyFocusRedirect
        onNewChat={
          c.activeAgent
            ? () =>
                // In the window a new chat is the home's: the page in front stays.
                hosted ? push(wsPaths.chatWithAgent(c.activeAgent!.id)) : startNewChat(c.activeAgent)
            : undefined
        }
        inputContextItems={contextItems}
        extraFocusRequest={composerFocus.focusRequest}
        appliedFocusRequest={composerFocus.appliedFocusRequest}
        onFocusRequestApplied={composerFocus.onFocusRequestApplied}
        onComposerDraftLoaded={composerFocus.onDraftLoaded}
        emptyState={
          <div
            key={c.activeSessionId ?? "new"}
            className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", emptyEnterClass)}
          >
            {c.currentSession?.branched_from ? (
              <BranchEmptyState session={c.currentSession} />
            ) : (
              <EmptyState
                agent={c.activeAgent}
                hasSessions={c.sessions.length > 0}
                onPickPrompt={c.sendConversationStarter}
              />
            )}
          </div>
        }
        listHeader={c.currentSession?.branched_from && <BranchOrigin session={c.currentSession} />}
        hideActiveWakeupCards
        beforeQueueSlot={
          <CollapsibleSlot slotKey="chat-wakeup-slot" visible={hasActiveWakeup}>
            {v1Enabled && c.activeSessionId ? (
              <V1ChatFollowupStrip sessionId={c.activeSessionId} wakeups={c.wakeups} />
            ) : (
              <ChatWakeupStrip sessionId={c.activeSessionId} wakeups={c.wakeups} />
            )}
          </CollapsibleSlot>
        }
        inputProjects={projectChat ? undefined : c.projects}
        inputProjectId={c.activeProjectId}
        inputProjectContextUnsupported={c.projectContextUnsupported}
        onInputProjectChange={projectChat ? undefined : changeProjectContext}
        inputIsProjectUpdating={c.isProjectUpdating}
        firstScreen={
          projectChat || c.currentSession?.branched_from
            ? undefined
            : {
                agents: c.availableAgents,
                firstTime: c.sessions.length === 0,
                onChooseAgent: chooseAgent,
              }
        }
      />
    </div>
    </ChatLookContext>
  );

  const cardRun = urlRun ? (
    <ChatLookContext value="page">
      <div className={cn("flex flex-1 flex-col min-h-0 @container", CHAT_PAGE_COLUMN)}>
        <RunView
          key={`${urlRun}:${urlRunAgent}`}
          wsId={c.wsId}
          issueId={urlRun}
          agentId={urlRunAgent}
          agent={c.availableAgents.find((agent) => agent.id === urlRunAgent) ?? null}
          leading={headerLeading}
        />
      </div>
    </ChatLookContext>
  ) : null;

  // Shift+Click on an issue mention, or Preview on its hover card, opens the
  // issue beside the conversation; the conversation narrows so both stay
  // whole. On a phone there is no room for two columns, so it becomes a flush
  // overlay drawer instead.
  const conversationWithPeek = (
    <IssuePeekHost
      scopeLabel={tIssues(($) => $.peek.conversation_scope)}
      scopeIcon={<MessageSquare className="size-3 shrink-0" aria-hidden="true" />}
    >
      <ChatPeekScope sessionId={c.activeSessionId} messages={c.messages} />
      {cardRun ?? conversation}
    </IssuePeekHost>
  );

  // -- Compact: list / conversation toggle -----------------------------------
  if (isCompact) {
    if (compactConversation) {
      return (
        <div className="flex flex-1 flex-col min-h-0">
          {!c.currentSession && !cardRun && (
            <div className="flex h-12 shrink-0 items-center px-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={backToList}
                className="gap-1.5 text-muted-foreground"
              >
                <ArrowLeft className="h-4 w-4" />
                {t(($) => $.page.title)}
              </Button>
            </div>
          )}
          {agentsUnread ? noAgentState : conversationWithPeek}
        </div>
      );
    }
    return (
      <div className="flex flex-1 flex-col min-h-0">
        {listHeader}
        {noAgentPage ? (
          noAgentState
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">{listBody}</div>
        )}
      </div>
    );
  }

  // -- Desktop: list column + conversation -----------------------------------
  const hasTarget = !agentsUnread && (!!c.activeSessionId || composingNew || !!cardRun || !noAgentPage);
  // Nothing to show yet: the last discussion may be about to open.
  const resuming = resumesLastChat && !c.activeSessionId && !composingNew && c.sessionsLoading;
  const conversationStage = (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {effectiveListCollapsed && !c.currentSession && !cardRun ? (
        <PageHeader
          leading={
            v1Enabled ? (
              <div className="flex items-center gap-1">
                <CollapsedNavTrigger />
                {v1HistoryToggle}
              </div>
            ) : undefined
          }
        >
          {v1Enabled && c.activeAgent ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ActorAvatar
                actorType="agent"
                actorId={c.activeAgent.id}
                size="sm"
                profileLink={false}
                showStatusDot
              />
              <span className="truncate text-body font-medium text-foreground">
                {c.activeAgent.name}
              </span>
            </div>
          ) : (
            <div className="flex-1" />
          )}
          {newChatButton}
        </PageHeader>
      ) : null}
      {resuming ? (
        <div className="min-h-0 flex-1" aria-busy="true" />
      ) : hasTarget ? (
        conversationWithPeek
      ) : (
        noAgentState
      )}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1">
      {hosted ? (
        <h1 className="sr-only">{t(($) => $.page.title)}</h1>
      ) : (
        <ListColumn
          collapsed={effectiveListCollapsed}
          width={v1Enabled ? "chat" : "list"}
          onToggle={v1Enabled ? () => setV1HistoryOpen((open) => !open) : undefined}
        >
          {listHeader}
          <div className="flex min-h-0 flex-1 flex-col">{listBody}</div>
        </ListColumn>
      )}
      {v1Enabled && !hosted && !effectiveListCollapsed ? (
        <WindowTitleBarProvider value={detailTitleBar}>
          {conversationStage}
        </WindowTitleBarProvider>
      ) : (
        conversationStage
      )}
    </div>
  );
}
