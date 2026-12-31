"use client";

// The agents of the side list: who waits, who works, what was not read, and the
// discussions under each. The quiet ones fold, and nothing is lost: every
// discussion of an agent is one row or one menu away.

import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspacePresenceMap } from "@multica/core/agents";
import { useChatStore } from "@multica/core/chat";
import { useSetChatSessionArchived, useUpdateChatSession } from "@multica/core/chat/mutations";
import { myChatWakeupsOptions, sortChatSessions } from "@multica/core/chat/queries";
import { inboxListOptions } from "@multica/core/inbox/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { agentListOptions } from "@multica/core/workspace/queries";
import type { PlanCard } from "@multica/core/projects/plan";
import type { Agent, ChatSession } from "@multica/core/types";
import { useSideListStore } from "@multica/core/window";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { Archive, ChevronRight, List, MessageCircle, MessageSquarePlus, MoreHorizontal, Plus } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ACTION_CLASS, BotRow } from "../chat/components/bot-list/bot-row";
import { ThreadRow } from "../chat/components/bot-list/thread-row";
import { useBotList } from "../chat/components/bot-list/use-bot-list";
import { useThreadActions } from "../chat/components/bot-list/use-thread-actions";
import { useChatSessionPrefetch } from "../chat/components/use-chat-session-prefetch";
import { useStopChatTask } from "../chat/components/use-stop-chat-task";
import { ActorAvatar } from "../common/actor-avatar";
import { CLOSED_ROW_MENU, type RowMenuState } from "../common/point-menu";
import { RowActionsPointMenu, type RowActionItem } from "../common/row-actions-menu";
import { useT } from "../i18n";
import { useNavigation } from "../navigation";
import { SHOWN_IDLE, sideAgents, type AgentSignals, type SideAgentEntry } from "./agents-model";
import { discussionsPath } from "./discussions-path";
import { SideRunning } from "./side-running";
import { SIDE_FOCUS, SIDE_ICON_BUTTON } from "./side-styles";
import { useMainAgent } from "./use-main-agent";
import { useWindowHost } from "./window-host";

const SECTION = "section:agents";
const agentKey = (id: string) => `agent:${id}`;
type MenuTarget = { agentId: string; sessionId: string | null };

/** The discussion on screen, and the agent an unsent one is addressed to. */
function useOnScreen() {
  const paths = useWorkspacePaths();
  const { pathname, searchParams } = useNavigation();
  const host = useWindowHost();
  const stored = useChatStore((s) => s.activeSessionId);
  const selected = useChatStore((s) => s.selectedAgentId);
  const chat = paths.chat();
  const onChat = pathname === chat && searchParams.get("home") !== "1";
  const sessionId =
    host?.place.kind === "chat" ? host.place.id : onChat ? (searchParams.get("session") ?? stored) : null;
  const archives = pathname.startsWith(`${chat}/all/`) ? decodeURIComponent(pathname.slice(chat.length + 5)) : null;
  return { sessionId, agentId: archives ?? (onChat && !sessionId ? selected : null) };
}

export function SideAgents({ wsId, cards }: { wsId: string; cards: readonly PlanCard[] }) {
  const { t } = useT("window");
  const { t: tChat } = useT("chat");
  const { t: tPilot } = useT("pilot");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { available, sessions } = useMainAgent(wsId);
  const { list, pendingTasks } = useBotList(wsId, available, sessions);
  const presence = useWorkspacePresenceMap(wsId);
  const agentsRead = useQuery(agentListOptions(wsId));
  const { data: inbox } = useQuery(inboxListOptions(wsId));
  const { data: wakeups } = useQuery(myChatWakeupsOptions(wsId));
  const onScreen = useOnScreen();
  const folded = useSideListStore((s) => s.folded);
  const setFolded = useSideListStore((s) => s.setFolded);
  const [idleOpen, setIdleOpen] = useState(false);
  const [idleAll, setIdleAll] = useState(false);
  const prefetch = useChatSessionPrefetch({ wsId, sessions, activeSessionId: onScreen.sessionId });
  const updateSession = useUpdateChatSession();
  const archive = useSetChatSessionArchived();
  const { stopTask, stoppingTaskId } = useStopChatTask(wsId);
  const [prompt, setPrompt] = useState<{ sessionId: string; kind: "rename" | "stop" } | null>(null);
  const [menu, setMenu] = useState<RowMenuState & { target: MenuTarget | null }>({ ...CLOSED_ROW_MENU, target: null });

  const taskBySession = useMemo(
    () => new Map((pendingTasks ?? []).map((task) => [task.chat_session_id, task.task_id])),
    [pendingTasks],
  );
  const promised = useMemo(
    () => new Set((wakeups ?? []).filter((w) => w.status === "active").map((w) => w.chat_session_id)),
    [wakeups],
  );
  const waitingAgents = useMemo(() => {
    const waiting = new Set<string>();
    for (const card of cards) if (card.ask !== null && card.owner.kind === "agent") waiting.add(card.owner.agentId);
    for (const item of inbox ?? []) {
      if (item.type === "agent_question" && !item.archived && item.actor_type === "agent" && item.actor_id) {
        waiting.add(item.actor_id);
      }
    }
    return waiting;
  }, [cards, inbox]);
  const signals: AgentSignals = {
    currentSessionId: onScreen.sessionId,
    currentAgentId: onScreen.agentId,
    waitingAgents,
    answering: new Set(taskBySession.keys()),
  };
  // Read at render: the list is drawn again whenever anything it shows changes.
  const { shown, idle } = sideAgents(list.bots, signals, Date.now());

  const onArchive = (session: ChatSession) => {
    if (session.id === onScreen.sessionId) {
      // The discussion on screen leaves: the one under it takes its place.
      const open = sortChatSessions(sessions.filter((s) => s.status !== "archived"));
      const at = open.findIndex((s) => s.id === session.id);
      const next = open[at + 1] ?? open[at - 1];
      if (next) push(paths.chatSession(next.id));
      else {
        useChatStore.getState().setActiveSession(null);
        push(paths.chat());
      }
    } else if (session.id === useChatStore.getState().activeSessionId) {
      useChatStore.getState().setActiveSession(null);
    }
    archive.mutate({ sessionId: session.id, archived: true });
  };
  const actions = useThreadActions({
    sessions,
    running: (sessionId) => taskBySession.has(sessionId),
    onArchive,
    onRename: (session) => setPrompt({ sessionId: session.id, kind: "rename" }),
    onStop: (session) => setPrompt({ sessionId: session.id, kind: "stop" }),
  });

  const open = (session: ChatSession) => {
    useChatStore.getState().requestComposerFocus(session.id, "page");
    push(paths.chatSession(session.id));
  };
  const newDiscussion = (agent: Agent) => push(paths.chatWithAgent(agent.id));

  const menuGroups = (target: MenuTarget | null): RowActionItem[][] => {
    if (!target) return [];
    if (target.sessionId) {
      const session = sessions.find((item) => item.id === target.sessionId);
      return session ? actions(session, false) : [];
    }
    const bot = list.bots.find((item) => item.agent.id === target.agentId);
    if (!bot) return [];
    const archived = sessions.filter((s) => s.agent_id === bot.agent.id && s.status === "archived").length;
    return [
      [
        {
          key: "new",
          icon: <Plus className="size-3.5" />,
          label: tChat(($) => $.bots.new_thread, { bot: bot.agent.name }),
          onSelect: () => newDiscussion(bot.agent),
        },
        {
          key: "all",
          icon: <MessageCircle className="size-3.5" />,
          label: t(($) => $.side.all_discussions),
          onSelect: () => push(discussionsPath(paths.chat(), bot.agent.id)),
        },
        {
          key: "archives",
          icon: <Archive className="size-3.5" />,
          label: t(($) => $.side.archives, { count: archived }),
          disabled: archived === 0,
          onSelect: () => push(discussionsPath(paths.chat(), bot.agent.id, "archived")),
        },
      ],
      ...(bot.main ? actions(bot.main, true) : []),
    ];
  };

  const status = (entry: SideAgentEntry): ReactNode => {
    const { bot } = entry;
    if (entry.rank === "waiting") return <span className="text-warning">{tPilot(($) => $.side.agent.waiting)}</span>;
    const offline = presence.byAgent.get(bot.agent.id)?.availability === "offline";
    // What it is doing says itself, unless nothing can run it.
    if (bot.state.kind === "working" || bot.state.kind === "failed") return undefined;
    if (offline) return tPilot(($) => $.side.agent.offline);
    if (bot.state.kind === "answering") return undefined;
    if (bot.state.kind === "waiting") return tPilot(($) => $.side.agent.queued);
    return tPilot(($) => $.side.agent.ready);
  };

  const renderThread = (session: ChatSession) => {
    const taskId = taskBySession.get(session.id);
    const kind = prompt?.sessionId === session.id ? prompt.kind : null;
    const current = session.id === onScreen.sessionId;
    const openMenu = (point: { x: number; y: number }) =>
      setMenu({ open: true, point, target: { agentId: session.agent_id, sessionId: session.id } });
    return (
      <div key={session.id} className="group/thread relative">
        <ThreadRow
          session={session}
          isCurrent={current}
          answering={!!taskId}
          waiting={promised.has(session.id)}
          unread={current ? 0 : (session.unread_count ?? (session.has_unread ? 1 : 0))}
          // The reply may end before the person confirms the stop.
          prompt={kind === "stop" && !taskId && !stoppingTaskId ? null : kind}
          stopping={!!stoppingTaskId}
          onSelect={() => open(session)}
          onPrefetch={() => prefetch(session.id)}
          onOpenMenu={openMenu}
          onStartRename={() => setPrompt({ sessionId: session.id, kind: "rename" })}
          onRename={(value) => {
            setPrompt(null);
            const title = value.trim();
            if (title && title !== (session.title ?? "")) updateSession.mutate({ sessionId: session.id, title });
          }}
          onStop={() => {
            if (taskId) stopTask(session.id, taskId, () => setPrompt(null));
          }}
          onCancelPrompt={() => setPrompt(null)}
        />
        {!kind && (
          <button
            type="button"
            aria-haspopup="menu"
            aria-label={t(($) => $.side.thread_actions, { title: session.title?.trim() || tChat(($) => $.window.untitled) })}
            onClick={(event) => {
              const at = event.currentTarget.getBoundingClientRect();
              openMenu({ x: at.left, y: at.bottom });
            }}
            className={cn(
              ACTION_CLASS,
              "absolute top-1/2 right-1 -translate-y-1/2 bg-popover opacity-0 group-hover/thread:opacity-100 group-focus-within/thread:opacity-100 [@media(hover:none)]:opacity-100",
            )}
          >
            <MoreHorizontal aria-hidden className="size-4" />
          </button>
        )}
      </div>
    );
  };

  const renderAgent = (entry: SideAgentEntry) => {
    const { bot, threads, unread } = entry;
    const { agent, main } = bot;
    const closed = threads.length > 0 && !!folded[agentKey(agent.id)];
    const openMenu = (point: { x: number; y: number }) =>
      setMenu({ open: true, point, target: { agentId: agent.id, sessionId: null } });
    const renaming = main && prompt?.sessionId === main.id;
    return (
      <div key={agent.id} data-side-agent={agent.id}>
        <BotRow
          bot={bot}
          wsId={wsId}
          isCurrent={entry.current && (!onScreen.sessionId || main?.id === onScreen.sessionId)}
          unread={unread}
          waiting={null}
          status={status(entry)}
          ring={entry.rank === "waiting" ? "wait" : undefined}
          foldable={threads.length > 0}
          folded={closed}
          onOpen={() => (main ? open(main) : newDiscussion(agent))}
          onNewThread={() => newDiscussion(agent)}
          onToggleFolded={() => setFolded(agentKey(agent.id), !closed)}
          onPrefetch={() => main && prefetch(main.id)}
          onOpenMenu={openMenu}
          actions={
            <button
              type="button"
              aria-haspopup="menu"
              aria-label={t(($) => $.side.thread_actions, { title: agent.name })}
              onClick={(event) => {
                const at = event.currentTarget.getBoundingClientRect();
                openMenu({ x: at.left, y: at.bottom });
              }}
              className={ACTION_CLASS}
            >
              <MoreHorizontal aria-hidden className="size-4" />
            </button>
          }
        />
        {renaming && main && renderThread(main)}
        {!closed && threads.length > 0 && (
          <div className="ml-6 border-l border-border pl-1">
            {threads.map(renderThread)}
            {entry.more > 0 && (
              <button
                type="button"
                onClick={() => push(discussionsPath(paths.chat(), agent.id))}
                className={cn("flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-caption text-muted-foreground hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}
              >
                <List aria-hidden className="size-3.5 shrink-0" />
                {t(($) => $.side.others, { count: entry.more })}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  /** A quiet agent takes one line, so that many of them leave the projects in view. */
  const renderIdle = (entry: SideAgentEntry) => {
    const { agent, main } = entry.bot;
    const openMenu = (point: { x: number; y: number }) =>
      setMenu({ open: true, point, target: { agentId: agent.id, sessionId: null } });
    return (
      <div
        key={agent.id}
        data-side-agent={agent.id}
        className="group/idle relative flex h-8 items-center rounded-md hover:bg-surface-hover"
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu({ x: event.clientX, y: event.clientY });
        }}
      >
        <button
          type="button"
          data-bot-row={agent.id}
          onClick={() => (main ? open(main) : newDiscussion(agent))}
          className={cn("flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left", SIDE_FOCUS)}
        >
          <ActorAvatar actorType="agent" actorId={agent.id} size="sm" profileLink={false} />
          <span className="min-w-0 flex-1 truncate text-body text-foreground">{agent.name}</span>
          {entry.rank === "waiting" && <span className="shrink-0 text-caption text-warning">{tPilot(($) => $.side.agent.waiting)}</span>}
        </button>
        <span className="absolute inset-y-0 right-1 flex items-center bg-popover opacity-0 group-hover/idle:opacity-100 group-focus-within/idle:opacity-100 [@media(hover:none)]:opacity-100">
          <button
            type="button"
            aria-label={tChat(($) => $.bots.new_thread, { bot: agent.name })}
            onClick={() => newDiscussion(agent)}
            className={ACTION_CLASS}
          >
            <Plus aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            aria-haspopup="menu"
            aria-label={t(($) => $.side.thread_actions, { title: agent.name })}
            onClick={(event) => {
              const at = event.currentTarget.getBoundingClientRect();
              openMenu({ x: at.left, y: at.bottom });
            }}
            className={ACTION_CLASS}
          >
            <MoreHorizontal aria-hidden className="size-4" />
          </button>
        </span>
      </div>
    );
  };

  const closed = !!folded[SECTION];
  const idleShown = idleOpen ? (idleAll ? idle : idle.slice(0, SHOWN_IDLE)) : [];

  // Up and down move between the agents and their discussions.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || event.metaKey || event.ctrlKey || event.altKey) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-bot-row], [data-chat-thread-row]")];
    const at = rows.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    // The task list under it has its own arrows.
    event.stopPropagation();
    rows[at + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
  };

  return (
    <section aria-label={t(($) => $.side.agents)} className="pb-2">
      <div className="flex h-8 items-center gap-1">
        <button
          type="button"
          aria-expanded={!closed}
          onClick={() => setFolded(SECTION, !closed)}
          className={cn("flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-2 text-left text-caption font-semibold text-muted-foreground hover:text-foreground", SIDE_FOCUS)}
        >
          <span className="truncate">{t(($) => $.side.agents)}</span>
          <ChevronRight aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", !closed && "rotate-90")} />
        </button>
        <SideRunning
          wsId={wsId}
          agents={available}
          sessions={sessions}
          cards={list.bots.flatMap((bot) => bot.cards)}
        />
        {available.length > 0 && (
          <DropdownMenu>
            <TooltipHint label={t(($) => $.side.new_discussion)} side="bottom">
              <DropdownMenuTrigger aria-label={t(($) => $.side.new_discussion)} className={SIDE_ICON_BUTTON}>
                <MessageSquarePlus aria-hidden className="size-4" />
              </DropdownMenuTrigger>
            </TooltipHint>
            <DropdownMenuContent align="end" className="max-h-80 w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t(($) => $.side.with_whom)}</DropdownMenuLabel>
                {available.map((agent) => (
                  <DropdownMenuItem key={agent.id} onClick={() => newDiscussion(agent)}>
                    <ActorAvatar actorType="agent" actorId={agent.id} size="sm" profileLink={false} />
                    <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                    {presence.byAgent.get(agent.id)?.availability === "offline" && (
                      <span className="shrink-0 text-caption text-muted-foreground">{tPilot(($) => $.side.agent.offline)}</span>
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {!closed && (
        <div onKeyDown={onKeyDown}>
          {list.bots.length === 0 ? (
            agentsRead.isError && !agentsRead.data ? (
              // Not "no agent": nothing is known of them.
              <div role="alert" className="px-2 py-1 text-caption text-muted-foreground">
                {t(($) => $.side.agents_failed)}
                <button type="button" onClick={() => void agentsRead.refetch()} className={cn("ml-2 rounded-sm font-medium text-foreground underline", SIDE_FOCUS)}>
                  {t(($) => $.side.retry)}
                </button>
              </div>
            ) : presence.loading ? (
              <div aria-busy className="flex flex-col gap-2 px-2 py-1">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-8 w-full" />
                ))}
              </div>
            ) : (
              <div className="px-2 py-1 text-caption text-muted-foreground">
                {t(($) => $.side.no_agent)}
                <button type="button" onClick={() => push(paths.newAgent())} className={cn("ml-2 rounded-sm font-medium text-foreground underline", SIDE_FOCUS)}>
                  {t(($) => $.side.create_agent)}
                </button>
              </div>
            )
          ) : (
            <>
              {shown.map(renderAgent)}
              {idle.length > 0 && (
                <button
                  type="button"
                  aria-expanded={idleOpen}
                  onClick={() => {
                    setIdleOpen((was) => !was);
                    setIdleAll(false);
                  }}
                  className={cn("flex h-7 w-full items-center gap-1 rounded-md px-2 text-left text-caption text-muted-foreground hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}
                >
                  <ChevronRight aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", idleOpen && "rotate-90")} />
                  {idle.every((entry) => entry.rank === "quiet")
                    ? t(($) => $.side.idle, { count: idle.length })
                    : t(($) => $.side.more_agents, { count: idle.length })}
                </button>
              )}
              {idleShown.map(renderIdle)}
              {idleOpen && idle.length > idleShown.length && (
                <button
                  type="button"
                  onClick={() => setIdleAll(true)}
                  className={cn("flex h-7 w-full items-center rounded-md px-2 text-left text-caption font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}
                >
                  {t(($) => $.side.show_all, { count: idle.length })}
                </button>
              )}
            </>
          )}
        </div>
      )}
      <RowActionsPointMenu
        menu={menu.target ? menu : CLOSED_ROW_MENU}
        onOpenChange={(next) => {
          if (!next) setMenu((current) => ({ ...current, open: false }));
        }}
        groups={menuGroups(menu.target)}
      />
    </section>
  );
}
