"use client";

import { ChevronRight, Plus } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useWorkspacePresenceMap } from "@multica/core/agents";
import { ActorAvatar } from "../../../common/actor-avatar";
import { BotRing, type BotRingState } from "../../../common/bot-ring";
import { DeferredTooltip } from "../../../common/deferred-tooltip";
import { shouldOpenRowMenu } from "../../../common/point-menu";
import { useLocale, useT } from "../../../i18n";
import { formatChatTime } from "../chat-thread-list";
import type { BotBlock } from "./bot-list-model";
import { UnreadBadge } from "./thread-row";

function BotStateLine({ bot, wsId }: { bot: BotBlock; wsId: string }) {
  const { t } = useT("chat");
  const presence = useWorkspacePresenceMap(wsId);
  const { state } = bot;
  switch (state.kind) {
    case "working":
      return (
        <span className="text-success">{t(($) => $.bots.working, { count: state.count })}</span>
      );
    case "waiting":
      return <>{t(($) => $.bots.waiting, { count: state.count })}</>;
    case "answering":
      // The message is queued, but nothing answers it until the agent is back.
      return presence.byAgent.get(bot.agent.id)?.availability === "offline" ? (
        <>{t(($) => $.list.waiting)}</>
      ) : (
        <span className="text-success">{t(($) => $.list.typing)}</span>
      );
    case "failed":
      return (
        <span className="text-destructive">
          {state.identifier
            ? t(($) => $.bots.failed_card, { card: state.identifier })
            : t(($) => $.bots.failed)}
        </span>
      );
    case "idle":
      return (
        <>
          {state.threads > 0
            ? t(($) => $.bots.idle_threads, { count: state.threads })
            : t(($) => $.bots.idle)}
        </>
      );
  }
}

/** The state line says the same in words. A queued run waits for a machine, not for a person. */
const RING: Record<BotBlock["state"]["kind"], BotRingState> = {
  working: "work",
  answering: "work",
  waiting: "rest",
  failed: "failed",
  idle: "rest",
};

function BotStateRing({ bot, wsId, state }: { bot: BotBlock; wsId: string; state?: BotRingState }) {
  const presence = useWorkspacePresenceMap(wsId);
  const away = bot.state.kind === "answering" && presence.byAgent.get(bot.agent.id)?.availability === "offline";
  return <BotRing state={state ?? (away ? "rest" : RING[bot.state.kind])} />;
}

export const ACTION_CLASS =
  "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring";

/** A bot: opens its main chat, starts a thread, folds what it holds. */
export function BotRow({
  bot,
  wsId,
  isCurrent,
  unread,
  waiting,
  foldable,
  folded,
  onOpen,
  onNewThread,
  onToggleFolded,
  onPrefetch,
  onOpenMenu,
  status,
  ring,
  actions,
}: {
  bot: BotBlock;
  wsId: string;
  isCurrent: boolean;
  unread: number;
  /** The bot promised to come back to its main chat. */
  waiting: React.ReactNode;
  foldable: boolean;
  folded: boolean;
  onOpen: () => void;
  onNewThread: () => void;
  onToggleFolded: () => void;
  onPrefetch: () => void;
  onOpenMenu: (point: { x: number; y: number }) => void;
  /** Said in place of what the agent is doing, when the caller knows better. */
  status?: React.ReactNode;
  ring?: BotRingState;
  /** More buttons beside the new discussion one. */
  actions?: React.ReactNode;
}) {
  const { t } = useT("chat");
  const locale = useLocale();
  const foldLabel = folded
    ? t(($) => $.bots.unfold, { bot: bot.agent.name })
    : t(($) => $.bots.fold, { bot: bot.agent.name });
  const newLabel = t(($) => $.bots.new_thread, { bot: bot.agent.name });

  return (
    <div
      className={cn(
        "group/bot relative flex min-w-0 items-center rounded-lg transition-colors",
        isCurrent ? "bg-accent" : "hover:bg-accent/50",
      )}
      onContextMenu={(event) => {
        if (!shouldOpenRowMenu(event)) return;
        event.preventDefault();
        onOpenMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <button
        type="button"
        data-bot-row={bot.agent.id}
        aria-current={isCurrent ? "true" : undefined}
        onClick={onOpen}
        onPointerEnter={onPrefetch}
        onFocus={onPrefetch}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="relative inline-flex shrink-0">
          <ActorAvatar actorType="agent" actorId={bot.agent.id} size="lg" profileLink={false} />
          <BotStateRing bot={bot} wsId={wsId} state={ring} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="min-w-0 truncate text-body font-semibold text-foreground">
              {bot.agent.name}
            </span>
            {waiting}
          </span>
          <span className="block truncate text-caption text-muted-foreground">
            {status ?? <BotStateLine bot={bot} wsId={wsId} />}
          </span>
        </span>
        <span
          className={cn(
            "flex shrink-0 items-center gap-2",
            // The actions take this place, so the row never changes size.
            "[@media(hover:hover)]:group-hover/bot:invisible [@media(hover:hover)]:group-focus-within/bot:invisible [@media(hover:none)]:hidden",
          )}
        >
          <UnreadBadge count={unread} />
          {bot.activityAt !== null && (
            <span className="text-caption tabular-nums text-muted-foreground">
              {formatChatTime(new Date(bot.activityAt).toISOString(), locale)}
            </span>
          )}
        </span>
      </button>
      <div
        className={cn(
          "flex shrink-0 items-center gap-0.5 pr-1",
          "[@media(hover:hover)]:absolute [@media(hover:hover)]:inset-y-0 [@media(hover:hover)]:right-0 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/bot:opacity-100 [@media(hover:hover)]:group-focus-within/bot:opacity-100",
        )}
      >
        <DeferredTooltip
          content={newLabel}
          trigger={
            <button type="button" aria-label={newLabel} onClick={onNewThread} className={ACTION_CLASS}>
              <Plus className="size-4" />
            </button>
          }
        />
        {actions}
        {foldable && (
          <DeferredTooltip
            content={foldLabel}
            trigger={
              <button
                type="button"
                aria-label={foldLabel}
                aria-expanded={!folded}
                onClick={onToggleFolded}
                className={ACTION_CLASS}
              >
                <ChevronRight
                  className={cn(
                    "size-4 transition-transform motion-reduce:transition-none",
                    !folded && "rotate-90",
                  )}
                />
              </button>
            }
          />
        )}
      </div>
    </div>
  );
}
