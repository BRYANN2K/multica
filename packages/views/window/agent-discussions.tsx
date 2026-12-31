"use client";

// Every discussion of one agent: all, not read, archived. What the side list
// folds away is found here, by title, and can be renamed, archived or restored.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useChatStore } from "@multica/core/chat";
import { useDeleteChatSession, useSetChatSessionArchived, useUpdateChatSession } from "@multica/core/chat/mutations";
import { chatSessionsOptions, pendingChatTasksOptions } from "@multica/core/chat/queries";
import { chatSessionPagesOptions } from "@multica/core/chat/session-pages";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import type { ChatSession } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { ArchiveRestore, MoreHorizontal, Plus, Trash2 } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { mainChatOf } from "../chat/components/bot-list/bot-list-model";
import { ACTION_CLASS } from "../chat/components/bot-list/bot-row";
import { useThreadActions } from "../chat/components/bot-list/use-thread-actions";
import { UnreadBadge } from "../chat/components/bot-list/thread-row";
import { ConfirmRow, formatChatTime } from "../chat/components/chat-thread-list";
import { SessionRenameInput } from "../chat/components/session-rename-input";
import { useStopChatTask } from "../chat/components/use-stop-chat-task";
import { ActorAvatar } from "../common/actor-avatar";
import { CLOSED_ROW_MENU, type RowMenuState } from "../common/point-menu";
import { RowActionsPointMenu, type RowActionItem } from "../common/row-actions-menu";
import { useLocale, useT } from "../i18n";
import { PageHeader } from "../layout/page-header";
import { useNavigation } from "../navigation";
import { SIDE_CHOSEN, SIDE_FOCUS } from "./side-styles";
import { useMainAgent } from "./use-main-agent";
import { newDiscussionPath } from "./discussions-path";

export const DISCUSSION_TABS = ["all", "unread", "archived"] as const;
export type DiscussionTab = (typeof DISCUSSION_TABS)[number];

const DAY = 24 * 60 * 60_000;

type Row = { kind: "heading"; key: string; label: string } | { kind: "session"; key: string; session: ChatSession };

const sessionAt = (session: ChatSession) => Date.parse(session.last_message?.created_at ?? session.updated_at) || 0;
const unreadOfSession = (session: ChatSession) => session.unread_count ?? (session.has_unread ? 1 : 0);

/** The order the server pages in: what asks for the person comes first. */
const REST = 3;
const rankOf = (session: ChatSession) =>
  session.pinned ? 0 : session.waits_for_you ? 1 : unreadOfSession(session) > 0 ? 2 : REST;

export function AgentDiscussions({ agentId, initialTab = "all" }: { agentId: string; initialTab?: DiscussionTab }) {
  const { t } = useT("window");
  const { t: tChat } = useT("chat");
  const locale = useLocale();
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { agents, loaded, available, sessions } = useMainAgent(wsId);
  const agent = agents.find((candidate) => candidate.id === agentId) ?? null;
  const talkable = available.some((candidate) => candidate.id === agentId);
  const [tab, setTab] = useState<DiscussionTab>(initialTab);
  const [search, setSearch] = useState("");
  const [prompt, setPrompt] = useState<{ sessionId: string; kind: "rename" | "stop" | "delete" } | null>(null);
  const [menu, setMenu] = useState<RowMenuState & { sessionId: string | null }>({ ...CLOSED_ROW_MENU, sessionId: null });
  const archive = useSetChatSessionArchived();
  const remove = useDeleteChatSession();
  const update = useUpdateChatSession();
  const { stopTask, stoppingTaskId } = useStopChatTask(wsId);
  const { data: pending } = useQuery(pendingChatTasksOptions(wsId));
  const taskBySession = useMemo(
    () => new Map((pending?.tasks ?? []).map((task) => [task.chat_session_id, task.task_id])),
    [pending],
  );

  const own = useMemo(() => sessions.filter((session) => session.agent_id === agentId), [sessions, agentId]);
  const main = useMemo(() => mainChatOf(own, agentId), [own, agentId]);

  // With a server that pages, the list comes in its order, a page at a time.
  const { data: all } = useQuery(chatSessionsOptions(wsId));
  const query = search.trim();
  const paged = useInfiniteQuery(
    chatSessionPagesOptions(wsId, { agentId, status: tab === "archived" ? "archived" : undefined, q: query || undefined }),
  );
  const served = !paged.isPlaceholderData && paged.data?.pages[0]?.paged === true;
  const source = useMemo(() => {
    if (!served) return own;
    // The whole list is what an action changes at once: it wins once it is read.
    const known = all && new Map(all.map((session) => [session.id, session]));
    return paged.data!.pages.flatMap((page) => page.sessions).flatMap((session) => (known ? (known.get(session.id) ?? []) : session));
  }, [served, own, all, paged.data]);
  const last = source.at(-1);
  // Past the first page without anything unread, no further page has any.
  const more = served && paged.hasNextPage && (tab !== "unread" || !last || rankOf(last) < REST);
  const grouped = tab !== "archived";

  const listed = useMemo(() => {
    const needle = query.toLowerCase();
    return source
      .filter((session) =>
        tab === "archived"
          ? session.status === "archived"
          : session.status !== "archived" && (tab !== "unread" || unreadOfSession(session) > 0),
      )
      .filter((session) => !needle || (session.title ?? "").toLowerCase().includes(needle))
      .sort((a, b) => (grouped ? rankOf(a) - rankOf(b) : 0) || sessionAt(b) - sessionAt(a));
  }, [source, tab, query, grouped]);

  // What asks for the person, then today, this week, and month by month.
  const rows = useMemo(() => {
    const today = new Date().setHours(0, 0, 0, 0);
    const year = new Date().getFullYear();
    const asking = [t(($) => $.discussions.pinned), t(($) => $.discussions.waiting), t(($) => $.discussions.unread)];
    const out: Row[] = [];
    let heading = "";
    for (const session of listed) {
      const at = sessionAt(session);
      const date = new Date(at);
      const label =
        (grouped ? asking[rankOf(session)] : undefined) ??
        (at >= today
          ? t(($) => $.discussions.today)
          : at >= today - 6 * DAY
            ? t(($) => $.discussions.week)
            : date.toLocaleDateString(locale, { month: "long", year: date.getFullYear() === year ? undefined : "numeric" }));
      if (label !== heading) out.push({ kind: "heading", key: `heading:${label}`, label });
      heading = label;
      out.push({ kind: "session", key: session.id, session });
    }
    return out;
  }, [listed, locale, t, grouped]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.kind === "heading" ? 32 : 56),
    getItemKey: (index) => rows[index]!.key,
    overscan: 8,
    initialRect: { width: 720, height: 720 },
  });

  // The next page is read as the end of this one comes near.
  const lastShown = virtualizer.getVirtualItems().at(-1)?.index ?? -1;
  const { fetchNextPage, isFetchingNextPage, isError } = paged;
  useEffect(() => {
    if (more && !isFetchingNextPage && !isError && lastShown >= rows.length - 8) void fetchNextPage();
  }, [more, isFetchingNextPage, isError, lastShown, rows.length, fetchNextPage]);

  const pendingFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const element = scrollRef.current?.querySelector<HTMLElement>(`[data-discussion="${pendingFocus.current}"]`);
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const id = (event.target as HTMLElement).dataset.discussion;
    if (!id) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    let index = rows.findIndex((row) => row.key === id) + step;
    while (rows[index]?.kind === "heading") index += step;
    const next = rows[index];
    if (!next) return;
    pendingFocus.current = next.key;
    virtualizer.scrollToIndex(index);
    scrollRef.current?.querySelector<HTMLElement>(`[data-discussion="${next.key}"]`)?.focus();
  };

  const open = (session: ChatSession) => {
    useChatStore.getState().requestComposerFocus(session.id, "page");
    push(paths.chatSession(session.id));
  };
  const setArchived = (session: ChatSession, archived: boolean) => {
    if (archived && useChatStore.getState().activeSessionId === session.id) useChatStore.getState().setActiveSession(null);
    archive.mutate({ sessionId: session.id, archived });
  };
  const actions = useThreadActions({
    sessions,
    running: (sessionId) => taskBySession.has(sessionId),
    onArchive: (session) => setArchived(session, true),
    onRename: (session) => setPrompt({ sessionId: session.id, kind: "rename" }),
    onStop: (session) => setPrompt({ sessionId: session.id, kind: "stop" }),
  });
  const groups = (sessionId: string | null): RowActionItem[][] => {
    const session = own.find((candidate) => candidate.id === sessionId);
    if (!session) return [];
    if (session.status !== "archived") return actions(session, main?.id === session.id);
    return [
      [
        {
          key: "restore",
          icon: <ArchiveRestore className="size-3.5" />,
          label: t(($) => $.discussions.restore),
          onSelect: () => setArchived(session, false),
        },
      ],
      [
        {
          key: "delete",
          icon: <Trash2 className="size-3.5" />,
          label: t(($) => $.discussions.delete),
          danger: true,
          onSelect: () => setPrompt({ sessionId: session.id, kind: "delete" }),
        },
      ],
    ];
  };

  const renderSession = (session: ChatSession) => {
    const title = session.title?.trim() || tChat(($) => $.window.untitled);
    const kind = prompt?.sessionId === session.id ? prompt.kind : null;
    const taskId = taskBySession.get(session.id);
    if (kind === "rename") {
      return (
        <div className="flex h-full items-center px-2">
          <SessionRenameInput
            initialValue={session.title ?? ""}
            onSubmit={(value) => {
              setPrompt(null);
              const next = value.trim();
              if (next && next !== (session.title ?? "")) update.mutate({ sessionId: session.id, title: next });
            }}
            onCancel={() => setPrompt(null)}
          />
        </div>
      );
    }
    if (kind === "delete" || (kind === "stop" && (taskId || stoppingTaskId))) {
      const stopping = kind === "stop";
      return (
        <div className="flex h-full items-center rounded-md bg-destructive/5 px-2">
          <ConfirmRow
            label={stopping ? tChat(($) => $.session_history.stop_dialog.title) : tChat(($) => $.session_history.delete_dialog.title)}
            cancelText={tChat(($) => $.session_history.delete_dialog.cancel)}
            confirmText={stopping ? tChat(($) => $.session_history.stop_dialog.confirm) : tChat(($) => $.session_history.delete_dialog.confirm)}
            pending={stopping ? !!stoppingTaskId : remove.isPending}
            onCancel={() => setPrompt(null)}
            onConfirm={() => {
              if (stopping) {
                if (taskId) stopTask(session.id, taskId, () => setPrompt(null));
                return;
              }
              setPrompt(null);
              remove.mutate(session.id);
            }}
          />
        </div>
      );
    }
    const unread = session.status === "archived" ? 0 : unreadOfSession(session);
    const openMenu = (point: { x: number; y: number }) => setMenu({ open: true, point, sessionId: session.id });
    return (
      <div className="group/row relative flex h-full items-center">
        <button
          type="button"
          data-discussion={session.id}
          onClick={() => open(session)}
          onContextMenu={(event) => {
            event.preventDefault();
            openMenu({ x: event.clientX, y: event.clientY });
          }}
          className={cn("flex h-13 min-w-0 flex-1 items-center gap-3 rounded-md px-2 text-left hover:bg-surface-hover", SIDE_FOCUS)}
        >
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-body", unread > 0 ? "font-semibold text-foreground" : "font-medium text-foreground")}>
              {title}
            </span>
            <span className="block truncate text-caption text-muted-foreground">{session.last_message?.content ?? ""}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2 group-hover/row:invisible group-focus-within/row:invisible">
            <UnreadBadge count={unread} />
            <span className="text-caption text-muted-foreground tabular-nums">
              {formatChatTime(new Date(sessionAt(session)).toISOString(), locale)}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-haspopup="menu"
          aria-label={t(($) => $.side.thread_actions, { title })}
          onClick={(event) => {
            const at = event.currentTarget.getBoundingClientRect();
            openMenu({ x: at.left, y: at.bottom });
          }}
          className={cn(
            ACTION_CLASS,
            "absolute right-2 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100",
          )}
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </button>
      </div>
    );
  };

  const emptyText = search.trim()
    ? t(($) => $.discussions.none_found)
    : tab === "unread"
      ? t(($) => $.discussions.none_unread)
      : tab === "archived"
        ? t(($) => $.discussions.none_archived)
        : t(($) => $.discussions.none);
  // An address can outlive its agent: say so, once the agents are known.
  const name = agent?.name ?? (loaded ? t(($) => $.discussions.removed_agent) : "...");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader>
        {agent && <ActorAvatar actorType="agent" actorId={agent.id} size="sm" profileLink={false} />}
        <h1 className="min-w-0 truncate text-body font-medium text-foreground">{t(($) => $.discussions.title, { name })}</h1>
        {!more && (
          <span className="shrink-0 text-caption text-muted-foreground">{t(($) => $.discussions.count, { count: listed.length })}</span>
        )}
        <div className="flex-1" />
        {talkable && (
          <Button size="sm" variant="ghost" onClick={() => push(newDiscussionPath(paths.chatWithAgent(agentId)))}>
            <Plus aria-hidden />
            {t(($) => $.side.new_discussion)}
          </Button>
        )}
      </PageHeader>
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-4 pt-3">
        <div className="flex shrink-0 flex-wrap items-center gap-2 pb-2">
          <div role="group" aria-label={t(($) => $.discussions.tabs)} className="flex items-center gap-1">
            {DISCUSSION_TABS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={tab === value}
                onClick={() => {
                  setTab(value);
                  setPrompt(null);
                }}
                className={cn("rounded-md px-2 py-1 text-caption hover:bg-surface-hover", SIDE_FOCUS, tab === value ? SIDE_CHOSEN : "text-muted-foreground")}
              >
                {t(($) => $.discussions[value])}
              </button>
            ))}
          </div>
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(($) => $.discussions.search)}
            aria-label={t(($) => $.discussions.search)}
            className="h-8 min-w-40 flex-1"
          />
        </div>
        <div ref={scrollRef} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto pb-4">
          {rows.length === 0 ? (
            <p className="px-2 py-6 text-center text-caption text-muted-foreground">{emptyText}</p>
          ) : (
            <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((item) => {
                const row = rows[item.index]!;
                return (
                  <div
                    key={item.key}
                    className="absolute top-0 left-0 w-full"
                    style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                  >
                    {row.kind === "heading" ? (
                      <h2 className="flex h-full items-end px-2 pb-1 text-caption font-semibold text-muted-foreground">{row.label}</h2>
                    ) : (
                      renderSession(row.session)
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <RowActionsPointMenu
        menu={menu.sessionId ? menu : CLOSED_ROW_MENU}
        onOpenChange={(next) => {
          if (!next) setMenu((current) => ({ ...current, open: false }));
        }}
        groups={groups(menu.sessionId)}
      />
    </div>
  );
}
