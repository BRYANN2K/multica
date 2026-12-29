"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlarmClock,
  Archive,
  ChevronRight,
  Link2,
  MessageCircle,
  Monitor,
  Pencil,
  Plus,
  Square,
} from "@multica/ui/icons";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Collapsible, CollapsibleContent } from "@multica/ui/components/ui/collapsible";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import { useBotListStore } from "@multica/core/chat";
import { useSetChatSessionPinned, useUpdateChatSession } from "@multica/core/chat/mutations";
import { myChatWakeupsOptions } from "@multica/core/chat/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import type { Agent, ChatSession } from "@multica/core/types";
import { CLOSED_ROW_MENU, type RowMenuState } from "../../../common/point-menu";
import { RowActionsPointMenu, type RowActionItem } from "../../../common/row-actions-menu";
import { useT } from "../../../i18n";
import { resolveClickIntent, useNavigation } from "../../../navigation";
import { useRestoredScrollRef } from "../../../platform";
import { ChatThreadList } from "../chat-thread-list";
import { useStopChatTask } from "../use-stop-chat-task";
import { filterBotBlocks, unreadOf, visibleThreads, type BotBlock } from "./bot-list-model";
import { BotRow } from "./bot-row";
import { BlockedCards, CardRow } from "./card-rows";
import { BOT_CHILD_ROW_CLASS } from "./row-styles";
import { ThreadRow } from "./thread-row";
import { useBotList } from "./use-bot-list";

type MenuTarget = { agentId: string; sessionId: string | null };
const NO_SESSIONS: ReadonlySet<string> = new Set();

/**
 * The chat page's left column: one block per bot, with its state, its threads
 * and its cards. A bot's main chat is its pinned one, opened from the bot
 * itself, so it is not listed a second time among the threads.
 */
export function BotList({
  wsId,
  search,
  agents,
  allAgents,
  sessions,
  activeSessionId,
  composingAgentId,
  onSelectSession,
  onStartChat,
  onArchive,
  onPrefetchSession,
  scrollRestoration = false,
}: {
  wsId: string;
  /** What the member typed in the column's `BotSearch`. */
  search: string;
  /** The bots the member can talk to. */
  agents: Agent[];
  /** Every agent, so an archived chat still names a bot that is gone. */
  allAgents: Agent[];
  sessions: ChatSession[];
  activeSessionId: string | null;
  /** The bot an unsent new conversation is addressed to. */
  composingAgentId: string | null;
  onSelectSession: (session: ChatSession) => void;
  onStartChat: (agent: Agent) => void;
  onArchive: (session: ChatSession) => void;
  onPrefetchSession: (sessionId: string) => void;
  /** Restore the column's scroll position for this route. */
  scrollRestoration?: boolean;
}) {
  const { t } = useT("chat");
  const { t: tCommon } = useT("common");
  const { t: tLayout } = useT("layout");
  const paths = useWorkspacePaths();
  const { getShareableUrl, openInNewTab, openInDesktop } = useNavigation();
  const { list, pendingTasks, cardsFailed, retryCards } = useBotList(wsId, agents, sessions);
  const { data: wakeups } = useQuery(myChatWakeupsOptions(wsId));
  const foldedBots = useBotListStore((s) => s.folded);
  const toggleFolded = useBotListStore((s) => s.toggleFolded);
  const restoreScrollRef = useRestoredScrollRef("list");
  const setPinned = useSetChatSessionPinned();
  const updateSession = useUpdateChatSession();
  const { stopTask, stoppingTaskId } = useStopChatTask(wsId);

  const [showArchived, setShowArchived] = useState(false);
  const [expandedBots, setExpandedBots] = useState(NO_SESSIONS);
  const [prompt, setPrompt] = useState<{ sessionId: string; kind: "rename" | "stop" } | null>(null);
  const [menu, setMenu] = useState<RowMenuState & { target: MenuTarget | null }>({
    ...CLOSED_ROW_MENU,
    target: null,
  });

  const searching = search.trim().length > 0;
  const shown = useMemo(() => filterBotBlocks(list, search), [list, search]);
  const waitingSessions = useMemo(
    () => new Set((wakeups ?? []).filter((w) => w.status === "active").map((w) => w.chat_session_id)),
    [wakeups],
  );
  const taskBySession = useMemo(
    () => new Map((pendingTasks ?? []).map((task) => [task.chat_session_id, task.task_id])),
    [pendingTasks],
  );
  const archivedCount = sessions.filter((session) => session.status === "archived").length;

  if (showArchived) {
    return (
      <ChatThreadList
        sessions={sessions}
        agents={allAgents}
        activeSessionId={activeSessionId}
        onSelectSession={onSelectSession}
        onArchive={onArchive}
        onPrefetchSession={onPrefetchSession}
        onLeaveArchive={() => setShowArchived(false)}
        scrollRestoration={scrollRestoration}
      />
    );
  }

  const openThread = (session: ChatSession, event: React.MouseEvent) => {
    // On the web a modifier click opens the chat in its own browser tab. The
    // desktop has one chat tab, so there it selects like any click.
    if (!openInNewTab && resolveClickIntent(event) !== "push") {
      window.open(getShareableUrl(`${paths.chat()}?session=${session.id}`), "_blank", "noopener");
      return;
    }
    onSelectSession(session);
  };

  /** One main chat per bot: the new one takes the pin, the others give it back. */
  const makeMain = (session: ChatSession) => {
    setPinned.mutate({ sessionId: session.id, pinned: true });
    for (const other of sessions) {
      if (other.agent_id === session.agent_id && other.id !== session.id && other.pinned) {
        setPinned.mutate({ sessionId: other.id, pinned: false });
      }
    }
  };

  const chatActions = (session: ChatSession, isMain: boolean): RowActionItem[][] => {
    const href = `${paths.chat()}?session=${session.id}`;
    return [
      [
        {
          key: "main",
          icon: <MessageCircle className="size-3.5" />,
          label: isMain ? t(($) => $.bots.unset_main) : t(($) => $.bots.set_main),
          onSelect: () =>
            isMain
              ? setPinned.mutate({ sessionId: session.id, pinned: false })
              : makeMain(session),
        },
        ...(isMain
          ? []
          : [
              {
                key: "rename",
                icon: <Pencil className="size-3.5" />,
                label: t(($) => $.header.rename),
                onSelect: () => setPrompt({ sessionId: session.id, kind: "rename" }),
              },
            ]),
        {
          key: "copy-link",
          icon: <Link2 className="size-3.5" />,
          label: tLayout(($) => $.rail.copy_link),
          onSelect: () => {
            void copyText(getShareableUrl(href)).then((ok) => {
              if (ok) toast.success(tLayout(($) => $.rail.link_copied));
            });
          },
        },
        ...(openInDesktop
          ? [
              {
                key: "open-in-desktop",
                icon: <Monitor className="size-3.5" />,
                label: tCommon(($) => $.navigation.open_in_desktop),
                onSelect: () => openInDesktop(href),
              },
            ]
          : []),
      ],
      [
        taskBySession.has(session.id) && !isMain
          ? {
              key: "stop",
              icon: <Square className="size-3 fill-current" />,
              label: t(($) => $.session_history.row_stop_aria),
              danger: true,
              onSelect: () => setPrompt({ sessionId: session.id, kind: "stop" }),
            }
          : {
              key: "archive",
              icon: <Archive className="size-3.5" />,
              label: t(($) => $.list.archive),
              disabled: taskBySession.has(session.id),
              onSelect: () => onArchive(session),
            },
      ],
    ];
  };

  const menuGroups = (target: MenuTarget | null): RowActionItem[][] => {
    if (!target) return [];
    if (target.sessionId) {
      const session = sessions.find((item) => item.id === target.sessionId);
      return session ? chatActions(session, false) : [];
    }
    const bot = list.bots.find((item) => item.agent.id === target.agentId);
    if (!bot) return [];
    return [
      [
        {
          key: "new",
          icon: <Plus className="size-3.5" />,
          label: t(($) => $.bots.new_thread, { bot: bot.agent.name }),
          onSelect: () => onStartChat(bot.agent),
        },
      ],
      ...(bot.main ? chatActions(bot.main, true) : []),
    ];
  };

  const renderThread = (session: ChatSession) => {
    const taskId = taskBySession.get(session.id);
    const kind = prompt?.sessionId === session.id ? prompt.kind : null;
    return (
      <ThreadRow
        key={session.id}
        session={session}
        isCurrent={session.id === activeSessionId}
        answering={!!taskId}
        waiting={waitingSessions.has(session.id)}
        unread={unreadOf(session, activeSessionId)}
        // The reply may end before the member confirms the stop.
        prompt={kind === "stop" && !taskId && !stoppingTaskId ? null : kind}
        stopping={!!stoppingTaskId}
        onSelect={(event) => openThread(session, event)}
        onPrefetch={() => onPrefetchSession(session.id)}
        onOpenMenu={(point) =>
          setMenu({ open: true, point, target: { agentId: session.agent_id, sessionId: session.id } })
        }
        onStartRename={() => setPrompt({ sessionId: session.id, kind: "rename" })}
        onRename={(value) => {
          setPrompt(null);
          const title = value.trim();
          if (title && title !== (session.title ?? "")) {
            updateSession.mutate({ sessionId: session.id, title });
          }
        }}
        onStop={() => {
          if (taskId) stopTask(session.id, taskId, () => setPrompt(null));
        }}
        onCancelPrompt={() => setPrompt(null)}
      />
    );
  };

  const renderBot = (bot: BotBlock) => {
    const { agent, main, threads, cards, blocked } = bot;
    const foldable = threads.length + cards.length + blocked.length > 0;
    // A search shows what it found, folded or not.
    const folded = foldable && !searching && !!foldedBots[agent.id];
    const rows = visibleThreads(threads, activeSessionId, searching || expandedBots.has(agent.id));
    const hidden = threads.length - rows.length;
    const mainUnread = unreadOf(main, activeSessionId);
    const threadsUnread = threads.reduce((sum, item) => sum + unreadOf(item, activeSessionId), 0);
    const mainWaits =
      (main && waitingSessions.has(main.id)) ||
      (folded && threads.some((item) => waitingSessions.has(item.id)));

    return (
      <li key={agent.id} data-bot-block={agent.id}>
        <BotRow
          bot={bot}
          wsId={wsId}
          isCurrent={
            main && activeSessionId ? main.id === activeSessionId : composingAgentId === agent.id
          }
          unread={mainUnread + (folded ? threadsUnread : 0)}
          waiting={
            mainWaits ? (
              <AlarmClock
                aria-label={t(($) => $.list.wakeup_active)}
                className="size-3.5 shrink-0 text-brand"
              />
            ) : null
          }
          foldable={foldable}
          folded={folded}
          onOpen={() => (main ? onSelectSession(main) : onStartChat(agent))}
          onNewThread={() => onStartChat(agent)}
          onToggleFolded={() => toggleFolded(agent.id)}
          onPrefetch={() => {
            if (main) onPrefetchSession(main.id);
          }}
          onOpenMenu={(point) =>
            setMenu({ open: true, point, target: { agentId: agent.id, sessionId: null } })
          }
        />
        <Collapsible open={foldable && !folded}>
          <CollapsibleContent>
            <div className="mt-0.5 mb-1 ml-6 flex flex-col border-l border-border pl-3">
              {rows.map(renderThread)}
              {hidden > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedBots((current) => new Set(current).add(agent.id))}
                  className={cn(BOT_CHILD_ROW_CLASS, "text-muted-foreground hover:bg-accent/50")}
                >
                  {t(($) => $.bots.more_threads, { count: hidden })}
                </button>
              )}
              {cards.map((card) => (
                <CardRow key={card.issueId} card={card} agentId={agent.id} />
              ))}
              <BlockedCards cards={blocked} agentId={agent.id} forceOpen={searching} />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </li>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {cardsFailed && (
        <div role="alert" className="mb-1 flex shrink-0 items-center gap-2 rounded-md bg-warning/10 py-1 pr-1 pl-2 text-caption">
          <span className="min-w-0 flex-1">{t(($) => $.bots.cards_error)}</span>
          <Button size="xs" variant="ghost" onClick={retryCards}>
            {t(($) => $.bots.retry)}
          </Button>
        </div>
      )}

      <div
        ref={scrollRestoration ? restoreScrollRef : undefined}
        data-tab-scroll-root={scrollRestoration ? "list" : undefined}
        data-chat-session-scroller=""
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]"
      >
        <ul className="flex flex-col gap-1">{shown.bots.map(renderBot)}</ul>
        {shown.others.length > 0 && (
          <section className="mt-3">
            <h2 className="px-2 pb-1 text-caption font-medium text-muted-foreground">
              {t(($) => $.bots.others)}
            </h2>
            {shown.others.map(renderThread)}
          </section>
        )}
        {searching && shown.bots.length + shown.others.length === 0 && (
          <p className="px-2 py-2 text-caption text-muted-foreground">{t(($) => $.bots.no_match)}</p>
        )}
        {archivedCount > 0 && !searching && (
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className="mt-2 flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-caption text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Archive aria-hidden className="size-4" />
            <span className="min-w-0 flex-1 truncate font-medium">{t(($) => $.list.archived_title)}</span>
            <span className="tabular-nums">{archivedCount}</span>
            <ChevronRight aria-hidden className="size-4 text-faint-foreground" />
          </button>
        )}
      </div>

      <RowActionsPointMenu
        menu={menu}
        onOpenChange={(open) => {
          if (!open) setMenu((current) => ({ ...current, open: false }));
        }}
        groups={menuGroups(menu.target)}
      />
    </div>
  );
}
