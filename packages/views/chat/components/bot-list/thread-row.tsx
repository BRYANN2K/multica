"use client";

import { AlarmClock, MessageCircle } from "@multica/ui/icons";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import type { ChatSession } from "@multica/core/types";
import { useT } from "../../../i18n";
import { V1_UNREAD_BADGE_CLASS } from "../../../layout/rail-styles";
import { shouldOpenRowMenu } from "../../../common/point-menu";
import { ConfirmRow } from "../chat-thread-list";
import { SessionRenameInput } from "../session-rename-input";
import { BOT_CHILD_ROW_CLASS } from "./row-styles";

export function UnreadBadge({ count }: { count: number }) {
  const { t } = useT("chat");
  if (count <= 0) return null;
  return (
    <span aria-label={t(($) => $.bots.unread, { count })} className={V1_UNREAD_BADGE_CLASS}>
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** One thread of a bot: a chat that is not its main one. */
export function ThreadRow({
  session,
  name,
  isCurrent,
  answering,
  waiting,
  unread,
  prompt,
  stopping,
  onSelect,
  onPrefetch,
  onOpenMenu,
  onRename,
  onStartRename,
  onStop,
  onCancelPrompt,
}: {
  session: ChatSession;
  /** Said instead of the chat's own title: a bot's main chat goes by the same name here and on its page. */
  name?: string;
  isCurrent: boolean;
  answering: boolean;
  /** The bot promised to come back to this chat. */
  waiting: boolean;
  unread: number;
  /** What replaces the row while the member answers it. */
  prompt: "rename" | "stop" | null;
  stopping: boolean;
  onSelect: (event: React.MouseEvent) => void;
  onPrefetch: () => void;
  onOpenMenu: (point: { x: number; y: number }) => void;
  onRename: (title: string) => void;
  onStartRename: () => void;
  onStop: () => void;
  onCancelPrompt: () => void;
}) {
  const { t } = useT("chat");
  const title = name ?? (session.title?.trim() || t(($) => $.window.untitled));

  if (prompt === "rename") {
    return (
      <div className={BOT_CHILD_ROW_CLASS}>
        <SessionRenameInput
          initialValue={session.title ?? ""}
          onSubmit={onRename}
          onCancel={onCancelPrompt}
        />
      </div>
    );
  }
  if (prompt === "stop") {
    return (
      <div className={cn(BOT_CHILD_ROW_CLASS, "bg-destructive/5")}>
        <ConfirmRow
          label={t(($) => $.session_history.stop_dialog.title)}
          cancelText={t(($) => $.session_history.stop_dialog.cancel)}
          confirmText={
            stopping
              ? t(($) => $.session_history.stop_dialog.confirming)
              : t(($) => $.session_history.stop_dialog.confirm)
          }
          pending={stopping}
          onCancel={onCancelPrompt}
          onConfirm={onStop}
        />
      </div>
    );
  }
  return (
    <button
      type="button"
      data-chat-thread-row={session.id}
      aria-current={isCurrent ? "true" : undefined}
      onClick={onSelect}
      onDoubleClick={onStartRename}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      onContextMenu={(event) => {
        if (!shouldOpenRowMenu(event)) return;
        event.preventDefault();
        onOpenMenu({ x: event.clientX, y: event.clientY });
      }}
      className={cn(
        BOT_CHILD_ROW_CLASS,
        isCurrent ? "bg-accent text-foreground" : "hover:bg-accent/50",
        unread > 0 && "font-medium text-foreground",
      )}
    >
      {answering ? (
        <Spinner aria-label={t(($) => $.list.typing)} className="size-3.5 text-success" />
      ) : (
        <MessageCircle aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {waiting && (
        <AlarmClock
          aria-label={t(($) => $.list.wakeup_active)}
          className="size-3.5 shrink-0 text-brand"
        />
      )}
      <UnreadBadge count={unread} />
    </button>
  );
}
