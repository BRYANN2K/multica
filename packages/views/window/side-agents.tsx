"use client";

// The agents of the side list, in an order that never follows activity: the
// person's own, else the alphabet. When there are more than the person wants to
// see, those that wait, work or have something unread are chosen first, and the
// others are one row away.

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { arrayMove } from "@dnd-kit/sortable";
import { useWorkspacePresenceMap } from "@multica/core/agents";
import { useChatStore } from "@multica/core/chat";
import { useSetChatSessionArchived, useUpdateChatSession } from "@multica/core/chat/mutations";
import { myChatWakeupsOptions, sortChatSessions } from "@multica/core/chat/queries";
import { inboxListOptions } from "@multica/core/inbox/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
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
import { PinToggleIcon } from "@multica/ui/components/common/toggle-icons";
import {
  Check,
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  List,
  MessageCircle,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  Settings,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ACTION_CLASS, BotRow } from "../chat/components/bot-list/bot-row";
import { ThreadRow, UnreadBadge } from "../chat/components/bot-list/thread-row";
import { useBotList } from "../chat/components/bot-list/use-bot-list";
import { useThreadActions } from "../chat/components/bot-list/use-thread-actions";
import { useChatSessionPrefetch } from "../chat/components/use-chat-session-prefetch";
import { useStopChatTask } from "../chat/components/use-stop-chat-task";
import { ActorAvatar } from "../common/actor-avatar";
import { CLOSED_ROW_MENU, type RowMenuState } from "../common/point-menu";
import { RowActionsPointMenu, type RowActionItem } from "../common/row-actions-menu";
import { useT } from "../i18n";
import { AppLink, useNavigation } from "../navigation";
import { agentsInOrder, pickShown, sideAgent, type AgentSignals, type SideAgentEntry } from "./agents-model";
import { discussionsPath, newDiscussionPath } from "./discussions-path";
import { SideDrag, useSideSortable } from "./side-drag";
import { SideRunning } from "./side-running";
import { SIDE_CHOSEN, SIDE_FOCUS, SIDE_ICON_BUTTON } from "./side-styles";
import { TaskMark } from "./task-mark";
import { useHeld } from "./use-held";
import { useMainAgent } from "./use-main-agent";
import { wholeRows } from "./whole-rows";
import { useWindowHost } from "./window-host";

const SECTION = "section:agents";
/** Unfolded under an agent; past it, the page of its discussions is the better list. */
const UNFOLDED_THREADS = 20;
const agentKey = (id: string) => `agent:${id}`;
type MenuTarget = { agentId: string; sessionId: string | null };

const SMALL_ROW = "flex h-7 w-full items-center gap-1 rounded-md px-2 text-left text-caption text-muted-foreground hover:bg-surface-hover hover:text-foreground";

/** Rows brought into view when an agent's other discussions unfold. */
const FIRST_ROWS = 5;
function showFirstRows(line: Element | null) {
  let row = line;
  for (let i = 0; i < FIRST_ROWS && row?.nextElementSibling; i++) row = row.nextElementSibling;
  row?.scrollIntoView?.({ block: "nearest" });
}

/** The discussion on screen, and the agent an unsent one is addressed to. */
function useOnScreen() {
  const paths = useWorkspacePaths();
  const { pathname, searchParams } = useNavigation();
  const host = useWindowHost();
  const stored = useChatStore((s) => s.activeSessionId);
  const selected = useChatStore((s) => s.selectedAgentId);
  const chat = paths.chat();
  const onChat = pathname === chat && searchParams.get("home") !== "1";
  // A run's conversation on screen is no discussion.
  const run = onChat ? searchParams.get("run") : null;
  const sessionId =
    host?.place.kind === "chat" ? host.place.id : onChat && !run ? (searchParams.get("session") ?? stored) : null;
  const archives = pathname.startsWith(`${chat}/all/`) ? decodeURIComponent(pathname.slice(chat.length + 5)) : null;
  const runAgentId = run ? searchParams.get("by") : null;
  return { sessionId, run, runAgentId, agentId: archives ?? runAgentId ?? (onChat && !sessionId ? selected : null) };
}

/** An agent's block, draggable to its place. */
function AgentBlock({ id, movable, children }: { id: string; movable: boolean; children: ReactNode }) {
  const { props, isDragging, line } = useSideSortable(id, movable);
  return (
    <div {...props} data-side-agent={id} className={cn("relative", isDragging && "opacity-40")}>
      {line}
      {children}
    </div>
  );
}

/** One of the agents behind "N more": one line. Memoised: there may be hundreds. */
const FoldedAgent = memo(function FoldedAgent({
  agent,
  rank,
  unread,
  onOpen,
  onNew,
  onMenu,
}: {
  agent: Agent;
  rank: SideAgentEntry["rank"];
  unread: number;
  onOpen: (agentId: string) => void;
  onNew: (agentId: string) => void;
  onMenu: (agentId: string, point: { x: number; y: number }) => void;
}) {
  const { t } = useT("window");
  const { t: tChat } = useT("chat");
  const { t: tPilot } = useT("pilot");
  return (
    <div
      data-side-agent={agent.id}
      data-line
      className="group/idle relative flex h-8 items-center rounded-md hover:bg-surface-hover"
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(agent.id, { x: event.clientX, y: event.clientY });
      }}
    >
      <button
        type="button"
        data-bot-row={agent.id}
        onClick={() => onOpen(agent.id)}
        className={cn("flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left", SIDE_FOCUS)}
      >
        <ActorAvatar actorType="agent" actorId={agent.id} size="sm" profileLink={false} />
        <span className="min-w-0 flex-1 truncate text-body text-foreground">{agent.name}</span>
        <span className="flex shrink-0 items-center gap-2 text-caption [@media(hover:hover)]:group-focus-within/idle:invisible [@media(hover:hover)]:group-hover/idle:invisible">
          {rank === "waiting" && <span className="text-warning">{tPilot(($) => $.side.agent.waiting)}</span>}
          {rank === "working" && <span className="text-success">{tPilot(($) => $.side.agent.working)}</span>}
          <UnreadBadge count={unread} />
        </span>
      </button>
      <span className="absolute inset-y-0 right-1 flex items-center opacity-0 group-focus-within/idle:opacity-100 group-hover/idle:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:opacity-100">
        <button type="button" aria-label={tChat(($) => $.bots.new_thread, { bot: agent.name })} onClick={() => onNew(agent.id)} className={ACTION_CLASS}>
          <Plus aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          aria-haspopup="menu"
          aria-label={t(($) => $.side.thread_actions, { title: agent.name })}
          onClick={(event) => {
            const at = event.currentTarget.getBoundingClientRect();
            onMenu(agent.id, { x: at.left, y: at.bottom });
          }}
          className={ACTION_CLASS}
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </button>
      </span>
    </div>
  );
});

/**
 * The agents as the window lists them, in their order, with what each one does:
 * the side list and the Studio agents menu say the same.
 */
export function useSideAgentEntries(wsId: string, cards: readonly PlanCard[]) {
  const { available, sessions } = useMainAgent(wsId);
  const { list, pendingTasks } = useBotList(wsId, available, sessions);
  const presence = useWorkspacePresenceMap(wsId);
  const agentsRead = useQuery(agentListOptions(wsId));
  const { data: inbox } = useQuery(inboxListOptions(wsId));
  const { data: wakeups } = useQuery(myChatWakeupsOptions(wsId));
  const onScreen = useOnScreen();
  const order = useSideListStore((s) => s.agentOrder[wsId]);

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
  // The tasks each agent asked a question on, and what their runs are called.
  const { questions, titles } = useMemo(() => {
    const questions = new Map<string, Set<string>>();
    const titles = new Map<string, string>();
    for (const item of inbox ?? []) {
      if (item.type !== "agent_question" || item.archived || !item.issue_id) continue;
      if (item.actor_type !== "agent" || !item.actor_id) continue;
      questions.set(item.actor_id, (questions.get(item.actor_id) ?? new Set()).add(item.issue_id));
      titles.set(item.issue_id, item.title);
    }
    // The plan keeps a task after its run ended, so a row that is held keeps its name.
    for (const card of cards) titles.set(card.issue.id, card.issue.title);
    return { questions, titles };
  }, [inbox, cards]);
  const signals: AgentSignals = {
    currentSessionId: onScreen.sessionId,
    currentAgentId: onScreen.agentId,
    waitingAgents,
    answering: new Set(taskBySession.keys()),
    questions,
  };
  const entries = agentsInOrder(
    list.bots.map((bot) => sideAgent(bot, signals)),
    order ?? [],
  );
  return { available, sessions, list, presence, agentsRead, onScreen, questions, titles, taskBySession, promised, order, entries };
}

export function SideAgents({ wsId, cards }: { wsId: string; cards: readonly PlanCard[] }) {
  const { t } = useT("window");
  const { t: tChat } = useT("chat");
  const { t: tPilot } = useT("pilot");
  const { t: tSettings } = useT("settings");
  const { t: tProjects } = useT("projects");
  const paths = useWorkspacePaths();
  const { push, pathname } = useNavigation();
  const { available, sessions, list, presence, agentsRead, onScreen, questions, titles, taskBySession, promised, order, entries } =
    useSideAgentEntries(wsId, cards);
  const folded = useSideListStore((s) => s.folded);
  const setFolded = useSideListStore((s) => s.setFolded);
  const setOrder = useSideListStore((s) => s.setAgentOrder);
  const pinned = useSideListStore((s) => s.pinnedAgents);
  const setPinned = useSideListStore((s) => s.setAgentPinned);
  const limit = useSideListStore((s) => s.agentLimit);
  const [restOpen, setRestOpen] = useState(false);
  const prefetch = useChatSessionPrefetch({ wsId, sessions, activeSessionId: onScreen.sessionId });
  const updateSession = useUpdateChatSession();
  const archive = useSetChatSessionArchived();
  const { stopTask, stoppingTaskId } = useStopChatTask(wsId);
  const [prompt, setPrompt] = useState<{ sessionId: string; kind: "rename" | "stop" } | null>(null);
  const [menu, setMenu] = useState<RowMenuState & { target: MenuTarget | null }>({ ...CLOSED_ROW_MENU, target: null });
  const byId = new Map(entries.map((entry) => [entry.bot.agent.id, entry]));
  const picked = pickShown(entries, { pinned, limit });
  // As a string, so that the same choice is the same value from one render to the next.
  const choice = JSON.stringify(
    entries
      .filter((e) => picked.has(e.bot.agent.id))
      .map((e) => [e.bot.agent.id, e.threads.map((s) => s.id), e.runs.map((run) => run.issueId)]),
  );
  const { value: held, hold } = useHeld(choice, `${limit}:${entries.length}:${Object.keys(pinned).join()}`);
  const listed = new Map(
    (JSON.parse(held) as [string, string[], string[]][]).map(([id, threads, runs]) => [id, { threads, runs }]),
  );
  // Agents whose other discussions are unfolded.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const shown = entries.filter((entry) => listed.has(entry.bot.agent.id));
  const rest = entries.filter((entry) => !listed.has(entry.bot.agent.id));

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

  const open = useCallback(
    (session: ChatSession) => {
      useChatStore.getState().requestComposerFocus(session.id, "page");
      push(paths.chatSession(session.id));
    },
    [push, paths],
  );

  // Stable for the memoised rows: they read what is current when they are used.
  const latest = useRef({ byId, open });
  latest.current = { byId, open };
  const newDiscussion = useCallback((agentId: string) => push(newDiscussionPath(paths.chatWithAgent(agentId))), [push, paths]);
  const openAgent = useCallback(
    (agentId: string) => {
      const main = latest.current.byId.get(agentId)?.bot.main;
      if (main) latest.current.open(main);
      else newDiscussion(agentId);
    },
    [newDiscussion],
  );
  const openAgentMenu = useCallback(
    (agentId: string, point: { x: number; y: number }) => setMenu({ open: true, point, target: { agentId, sessionId: null } }),
    [],
  );

  const shownIds = shown.map((entry) => entry.bot.agent.id);
  const move = (id: string, over: string) => {
    const all = entries.map((entry) => entry.bot.agent.id);
    const from = all.indexOf(id);
    const to = all.indexOf(over);
    if (from >= 0 && to >= 0 && from !== to) setOrder(wsId, arrayMove(all, from, to));
  };
  const pendingFocus = useRef<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    body.current?.querySelector<HTMLElement>(`[data-bot-row="${pendingFocus.current}"]`)?.focus();
    pendingFocus.current = null;
  });
  /** The move of an agent one place up or down among those shown, or null at the end. */
  const step = (id: string, by: -1 | 1) => {
    const at = shownIds.indexOf(id);
    const over = shownIds[at + by];
    if (at < 0 || !over) return null;
    return () => {
      pendingFocus.current = id;
      move(id, over);
    };
  };

  const menuGroups = (target: MenuTarget | null): RowActionItem[][] => {
    if (!target) return [];
    if (target.sessionId) {
      const session = sessions.find((item) => item.id === target.sessionId);
      return session ? actions(session, false) : [];
    }
    const bot = byId.get(target.agentId)?.bot;
    if (!bot) return [];
    const { id, name } = bot.agent;
    const archived = sessions.filter((s) => s.agent_id === id && s.status === "archived").length;
    const up = step(id, -1);
    const down = step(id, 1);
    return [
      [
        {
          key: "new",
          icon: <Plus className="size-3.5" />,
          label: tChat(($) => $.bots.new_thread, { bot: name }),
          onSelect: () => newDiscussion(id),
        },
        {
          key: "all",
          icon: <MessageCircle className="size-3.5" />,
          label: t(($) => $.side.all_discussions),
          onSelect: () => push(discussionsPath(paths.chat(), id)),
        },
        {
          key: "archives",
          icon: <Archive className="size-3.5" />,
          label: t(($) => $.side.archives, { count: archived }),
          disabled: archived === 0,
          onSelect: () => push(discussionsPath(paths.chat(), id, "archived")),
        },
      ],
      [
        {
          key: "settings",
          icon: <Settings className="size-3.5" />,
          label: t(($) => $.side.agent_settings),
          onSelect: () => push(paths.agentDetail(id)),
        },
        {
          key: "pin",
          icon: <PinToggleIcon pinned={!!pinned[id]} className="size-3.5" />,
          label: pinned[id] ? tProjects(($) => $.page.unpin) : tProjects(($) => $.page.pin),
          onSelect: () => setPinned(id, !pinned[id]),
        },
        ...(shownIds.includes(id)
          ? [
              {
                key: "up",
                icon: <ArrowUp className="size-3.5" />,
                label: tSettings(($) => $.issue_statuses.actions.move_up),
                disabled: !up,
                onSelect: () => up?.(),
              },
              {
                key: "down",
                icon: <ArrowDown className="size-3.5" />,
                label: tSettings(($) => $.issue_statuses.actions.move_down),
                disabled: !down,
                onSelect: () => down?.(),
              },
            ]
          : []),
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

  const renderThread = (session: ChatSession, name?: string) => {
    const taskId = taskBySession.get(session.id);
    const kind = prompt?.sessionId === session.id ? prompt.kind : null;
    const current = session.id === onScreen.sessionId;
    const openMenu = (point: { x: number; y: number }) =>
      setMenu({ open: true, point, target: { agentId: session.agent_id, sessionId: session.id } });
    return (
      <div key={session.id} data-line className="group/thread relative">
        <ThreadRow
          session={session}
          name={name}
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
            aria-label={t(($) => $.side.thread_actions, { title: name ?? (session.title?.trim() || tChat(($) => $.window.untitled)) })}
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

  const renderRun = (agentId: string, issueId: string) => {
    const bot = byId.get(agentId)!.bot;
    const waits = !!questions.get(agentId)?.has(issueId);
    const card = bot.cards.find((c) => c.issueId === issueId);
    const title = titles.get(issueId) ?? card?.title ?? card?.identifier ?? "…";
    const identifier = card?.identifier ?? cards.find((c) => c.issue.id === issueId)?.issue.identifier ?? null;
    const page = paths.issueDetail(issueRouteRef({ id: issueId, identifier }));
    const current = waits ? pathname === page : onScreen.run === issueId && onScreen.runAgentId === agentId;
    return (
      <AppLink
        key={issueId}
        // A question is read and answered on the task; its run has nowhere to.
        href={waits ? page : paths.chatRun(issueId, agentId)}
        data-line
        data-side-run={issueId}
        aria-current={current ? "page" : undefined}
        title={title}
        className={cn(SMALL_ROW, "gap-2 text-label text-foreground", SIDE_FOCUS, current && SIDE_CHOSEN)}
      >
        {waits ? (
          <TaskMark state="waiting" label={tPilot(($) => $.side.state.waiting)} />
        ) : card?.state === "running" ? (
          <TaskMark state="working" label={tPilot(($) => $.side.state.working)} />
        ) : (
          // It ended while the person was on the list: the row stays until they leave.
          <Check aria-label={t(($) => $.side.run_ended)} className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </AppLink>
    );
  };

  const renderAgent = (entry: SideAgentEntry) => {
    const { bot, unread } = entry;
    const { agent, main } = bot;
    const kept = listed.get(agent.id);
    const all = main ? [main, ...bot.threads] : bot.threads;
    const threads = (kept?.threads ?? []).flatMap((id) => all.find((s) => s.id === id) ?? []);
    const runs = kept?.runs ?? [];
    const others = all.filter((s) => !threads.includes(s));
    const open = unfolded.has(agent.id);
    const rows = [
      ...runs.map((issueId) => renderRun(agent.id, issueId)),
      ...threads.map((session) =>
        session === main ? (
          <div key={session.id} title={t(($) => $.side.main_discussion)}>
            {renderThread(session, tChat(($) => $.header.main_chat))}
          </div>
        ) : (
          renderThread(session)
        ),
      ),
    ];
    const closed = rows.length > 0 && !!folded[agentKey(agent.id)];
    const renaming = main && prompt?.sessionId === main.id && !threads.includes(main);
    const othersLabel = t(($) => $.side.others, { count: others.length });
    return (
      <AgentBlock key={agent.id} id={agent.id} movable={shown.length > 1}>
        <div data-line>
          <BotRow
            bot={bot}
            wsId={wsId}
            isCurrent={entry.current && (!onScreen.sessionId || main?.id === onScreen.sessionId)}
            unread={unread}
            waiting={null}
            status={status(entry)}
            ring={entry.rank === "waiting" ? "wait" : undefined}
            foldable={rows.length > 0}
            folded={closed}
            onOpen={() => openAgent(agent.id)}
            onNewThread={() => newDiscussion(agent.id)}
            onToggleFolded={() => setFolded(agentKey(agent.id), !closed)}
            onPrefetch={() => main && prefetch(main.id)}
            onOpenMenu={(point) => openAgentMenu(agent.id, point)}
            actions={
              <button
                type="button"
                aria-haspopup="menu"
                aria-label={t(($) => $.side.thread_actions, { title: agent.name })}
                onClick={(event) => {
                  const at = event.currentTarget.getBoundingClientRect();
                  openAgentMenu(agent.id, { x: at.left, y: at.bottom });
                }}
                className={ACTION_CLASS}
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </button>
            }
          />
        </div>
        {renaming && main && renderThread(main)}
        {!closed && rows.length > 0 && (
          <div className="ml-6 border-l border-border pl-1">
            {rows.slice(0, -1)}
            {/* The others take no row: a count at the end of the last one unfolds them. */}
            <div className="flex items-center">
              <div className="min-w-0 flex-1">{rows.at(-1)}</div>
              {others.length > 0 && (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={othersLabel}
                  title={othersLabel}
                  onClick={(event) => {
                    const line = event.currentTarget.parentElement;
                    setUnfolded((was) => {
                      const next = new Set(was);
                      if (!next.delete(agent.id)) next.add(agent.id);
                      return next;
                    });
                    // Under the last agent in view, the rows open below the edge: bring the first ones up.
                    if (!open) requestAnimationFrame(() => showFirstRows(line));
                  }}
                  className={cn("flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md px-1 text-caption text-muted-foreground tabular-nums hover:bg-surface-hover hover:text-foreground", open && "bg-surface-hover text-foreground", SIDE_FOCUS)}
                >
                  +{others.length}
                </button>
              )}
            </div>
            {open && others.length > 0 && (
              <>
                {sortChatSessions(others).slice(0, UNFOLDED_THREADS).map((session) => renderThread(session))}
                {others.length > UNFOLDED_THREADS && (
                  <button type="button" data-line onClick={() => push(discussionsPath(paths.chat(), agent.id))} className={cn(SMALL_ROW, "gap-2", SIDE_FOCUS)}>
                    <List aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate">{t(($) => $.side.all_discussions)}</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </AgentBlock>
    );
  };

  const closed = !!folded[SECTION];

  // Up and down move between the agents and their discussions; with Alt, the agent itself.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || event.metaKey || event.ctrlKey) return;
    const target = event.target as HTMLElement;
    const by = event.key === "ArrowDown" ? 1 : -1;
    if (event.altKey) {
      const id = target.dataset.botRow;
      if (!id) return;
      event.preventDefault();
      step(id, by)?.();
      return;
    }
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-bot-row], [data-chat-thread-row], [data-side-run]")];
    const at = rows.indexOf(target);
    if (at < 0) return;
    event.preventDefault();
    rows[at + by]?.focus();
  };

  return (
    <section aria-label={t(($) => $.side.agents)} className="flex max-h-max min-h-0 flex-[1_1_0] flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1">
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
                {agentsInOrder(entries, order ?? []).map(({ bot: { agent } }) => (
                  <DropdownMenuItem key={agent.id} onClick={() => newDiscussion(agent.id)}>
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
        <div ref={body} onKeyDown={onKeyDown} {...hold} className="flex min-h-0 flex-col">
          {/* Only the agents scroll: the two ways out under them are always there. */}
          <div ref={wholeRows} className="min-h-0 overflow-y-auto">
            <div>
              {entries.length === 0 ? (
                agentsRead.isError && !agentsRead.data ? (
                  // Not "no agent": nothing is known of them.
                  <div role="alert" className="px-2 py-1 text-caption text-muted-foreground">
                    {t(($) => $.side.agents_failed)}
                    <button type="button" onClick={() => void agentsRead.refetch()} className={cn("ml-2 rounded-sm font-medium text-foreground underline", SIDE_FOCUS)}>
                      {t(($) => $.side.retry)}
                    </button>
                  </div>
                ) : agentsRead.isPending || presence.loading ? (
                  <div aria-busy className="flex flex-col gap-2 px-2 py-1">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-8 w-full" />
                    ))}
                  </div>
                ) : (
                  <p className="px-2 py-1 text-caption text-muted-foreground">{t(($) => $.side.no_agent)}</p>
                )
              ) : (
                <>
                  <SideDrag ids={shownIds} onMove={move}>
                    {shown.map(renderAgent)}
                  </SideDrag>
                  {rest.length > 0 && (
                    <button type="button" data-line aria-expanded={restOpen} data-more-agents={restOpen} onClick={() => setRestOpen((was) => !was)} className={cn(SMALL_ROW, SIDE_FOCUS)}>
                      <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform motion-reduce:transition-none", restOpen && "rotate-90")} />
                      <span className="truncate">{t(($) => $.side.more_agents, { count: rest.length })}</span>
                    </button>
                  )}
                  {restOpen &&
                    rest.map((entry) => (
                      <FoldedAgent
                        key={entry.bot.agent.id}
                        agent={entry.bot.agent}
                        rank={entry.rank}
                        unread={entry.unread}
                        onOpen={openAgent}
                        onNew={newDiscussion}
                        onMenu={openAgentMenu}
                      />
                    ))}
                </>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center text-caption text-muted-foreground">
            <AppLink href={paths.agents()} className={cn("flex h-7 items-center rounded-md px-2 hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}>
              {t(($) => $.side.all_agents)}
              {/* Fewer may be in view than there are. */}
              {entries.length > 0 && <span className="whitespace-pre tabular-nums">{` ${entries.length}`}</span>}
            </AppLink>
            <span aria-hidden>·</span>
            <AppLink href={paths.newAgent()} className={cn("flex h-7 items-center rounded-md px-2 hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}>
              {t(($) => $.side.new_agent)}
            </AppLink>
          </div>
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
