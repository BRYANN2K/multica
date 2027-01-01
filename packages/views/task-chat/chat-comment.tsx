"use client";

/**
 * One comment of a task, drawn as a message: a person's on the right, an
 * agent's as its answer. Every action is the task page's own.
 */
import { memo, useState } from "react";
import type { TimelineEntry, UpdateIssueRequest } from "@multica/core/types";
import { isDeletedComment } from "@multica/core/issues/comment-deletion";
import { useCommentBodyFoldStore, useCommentComposerStore } from "@multica/core/issues/stores";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { QuickEmojiPicker } from "@multica/ui/components/common/quick-emoji-picker";
import { ReactionBar } from "@multica/ui/components/common/reaction-bar";
import { CheckCircle2, ChevronUp, CornerUpLeft, ListChevronsDownUp, Loader2, MoreHorizontal, RotateCcw } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { MenuActionGroups } from "../common/context-menu-scope";
import { dropdownPrimitives } from "../common/menu-primitives";
import { shouldOpenRowMenu, useRowMenu } from "../common/point-menu";
import { ReadonlyContent } from "../editor";
import { CommentBodyContent, commentVisibleText, isOpenQuestion } from "../issues/components/agent-question-card";
import { AppCallChips } from "../issues/components/app-call-chips";
import { anchorCommentTopOnCollapse, CollapsibleCommentBody } from "../issues/components/collapsible-comment-body";
import {
  AttachmentList,
  CommentEditForm,
  commentPermissions,
  DeleteCommentDialog,
  FailedCommentRecoveryBar,
  PinnedMarker,
  ReplyToQuote,
  SecretBadge,
  SecretNotice,
  TaskCommentRetryButton,
  useAfterMenuClose,
  useCommentMenuGroups,
  useCommentScope,
} from "../issues/components/comment-card";
import { commentHighlightClass } from "../issues/components/comment-highlight";
import { CommentMcpBadge } from "../issues/components/comment-mcp-badge";
import { CommentReplyActions } from "../issues/components/comment-reply-actions";
import { SteerBadge, SteerReceipts } from "../issues/components/steer-receipts";
import { WakeupSourceChip } from "../issues/components/wakeup-source-chip";
import { useLocale, useT } from "../i18n";

export interface CommentActions {
  onEdit: (commentId: string, content: string, attachmentIds: string[], suppressAgentIds?: string[], contentBase?: string) => Promise<void>;
  onDelete: (commentId: string) => void;
  onToggleReaction: (commentId: string, emoji: string) => void;
  onResolveToggle: (commentId: string, resolved: boolean) => void;
  /** Absent for a guest. */
  onPinToggle?: (commentId: string, pinned: boolean) => void;
  onCreateSubIssue?: (commentId: string, prompt?: string) => void;
  onUpdateIssue?: (updates: Partial<UpdateIssueRequest>, options?: { skipRunConfirm?: boolean }) => void;
  onCopyLink: (commentId: string) => void;
  onJump: (commentId: string) => void;
  onReply: (entry: TimelineEntry) => void;
  onRetryPending: (clientId: string) => void;
  onEditPending: (entry: TimelineEntry) => void;
  onDiscardPending: (clientId: string) => void;
}

export interface ChatCommentProps {
  issueId: string;
  entry: TimelineEntry;
  parent?: TimelineEntry;
  actions: CommentActions;
  currentUserId?: string;
  canModerate: boolean;
  /** Read under its run's head, which already names the author. */
  bare?: boolean;
  /** Its question is asked again at the end of the thread, where it is answered. */
  askedBelow?: boolean;
  highlighted?: boolean;
  /** Folds the resolved thread this comment heads. */
  onCollapse?: () => void;
  hasReplies?: boolean;
  /** A reply to this thread is half written. */
  onResumeDraft?: (entry: TimelineEntry) => void;
}

/** A time of day on the day itself, the day as well before that. */
export function useMessageTime() {
  const locale = useLocale();
  return (iso: string) => {
    const at = new Date(iso);
    const today = at.toDateString() === new Date().toDateString();
    return new Intl.DateTimeFormat(locale, today
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);
  };
}

export const ChatComment = memo(function ChatComment({
  issueId,
  entry,
  parent,
  actions,
  currentUserId,
  canModerate,
  bare = false,
  askedBelow = false,
  highlighted = false,
  onCollapse,
  hasReplies = false,
  onResumeDraft,
}: ChatCommentProps) {
  const { t } = useT("issues");
  const { t: tc } = useT("taskchat");
  const { getActorName } = useActorName();
  const messageTime = useMessageTime();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reactionOpen, setReactionOpen] = useState(false);
  const [long, setLong] = useState(false);
  const autoFold = useCommentComposerStore((s) => s.autoFoldLongComments);
  const expanded = useCommentBodyFoldStore((s) => s.expandedIds.has(entry.id));
  const rowMenu = useRowMenu();
  const afterClose = useAfterMenuClose();
  const pending = entry.optimistic_status === "pending";
  const optimistic = !!entry.optimistic_status;
  const deleted = isDeletedComment(entry);
  const person = entry.actor_type === "member";
  const mine = person && entry.actor_id === currentUserId;
  const platform = entry.actor_type === "system" || entry.comment_type === "system";
  const name = entry.actor_name || getActorName(entry.actor_type, entry.actor_id);
  const { canEditEntry, canDeleteEntry } = commentPermissions(entry, currentUserId, canModerate);
  const resolved = !!entry.resolved_at;
  const menuGroups = useCommentMenuGroups({
    entry,
    editing,
    canEdit: canEditEntry,
    canDelete: canDeleteEntry,
    resolve: resolved
      ? { icon: <RotateCcw className="size-3.5" />, label: t(($) => $.comment.resolve.unresolve_action), onSelect: () => actions.onResolveToggle(entry.id, false) }
      : { icon: <CheckCircle2 className="size-3.5" />, label: t(($) => (entry.parent_id ? $.comment.resolve.resolve_with_comment_action : $.comment.resolve.resolve_thread_action)), onSelect: () => actions.onResolveToggle(entry.id, true) },
    onPinToggle: actions.onPinToggle,
    onStartEdit: () => setEditing(true),
    onReply: currentUserId ? afterClose.schedule(() => actions.onReply(entry)) : undefined,
    onAddReaction: afterClose.schedule(() => setReactionOpen(true)),
    onCopyLink: actions.onCopyLink,
    onCreateSubIssue: actions.onCreateSubIssue,
    onDelete: () => setConfirmDelete(true),
  });
  const scopeRef = useCommentScope(entry, editing || optimistic || deleted ? null : menuGroups, actions.onCreateSubIssue);

  if (deleted) {
    return (
      <p id={`comment-${entry.id}`} className="py-1 text-caption italic text-muted-foreground">
        {t(($) => $.comment.deleted_placeholder)}
      </p>
    );
  }

  const reactions = entry.reactions ?? [];
  const body = (
    <CollapsibleCommentBody
      commentId={entry.id}
      content={commentVisibleText(entry)}
      exemptFromAutoFold={highlighted || isOpenQuestion(entry)}
      onOverflowChange={setLong}
    >
      <div
        tabIndex={currentUserId ? 0 : undefined}
        role="group"
        aria-label={t(($) => $.reply.annotations.source_label, { name })}
        data-comment-content={entry.id}
        data-find-unit={entry.id}
        className="text-body break-words"
      >
        {askedBelow && entry.question
          ? <ReadonlyContent content={entry.question.text || entry.question.questions.map((q) => q.title).join("\n\n")} attachments={entry.attachments} />
          : <CommentBodyContent issueId={issueId} entry={entry} />}
      </div>
    </CollapsibleCommentBody>
  );

  // What stays in sight under a message; each part draws nothing when it does not apply.
  const markers = (
    <>
      {pending && (
        <span className="inline-flex items-center gap-1">
          <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
          {t(($) => $.comment.sending)}
        </span>
      )}
      <PinnedMarker entry={entry} />
      <SecretBadge issueId={issueId} commentId={entry.id} />
      <CommentMcpBadge entry={entry} currentUserId={currentUserId} />
      <SteerBadge issueId={issueId} entry={entry} />
      {resolved && entry.parent_id && <span className="font-medium text-success">{t(($) => $.comment.resolve.resolution_badge)}</span>}
      {autoFold && long && expanded && !editing && (
        <Button variant="ghost" size="xs" className="h-5 text-muted-foreground" onClick={() => {
          anchorCommentTopOnCollapse(entry.id, document.getElementById(`comment-${entry.id}`));
          useCommentBodyFoldStore.getState().collapse(entry.id);
        }}>
          <ChevronUp />
          {t(($) => $.comment.fold.collapse_short)}
        </Button>
      )}
    </>
  );

  // The time and the actions, out of the way until the message is pointed at or
  // focused. They stay in the page, so the keyboard reaches them.
  const toolbar = !optimistic && !editing && (
    <div data-comment-actions className="flex shrink-0 items-center gap-0.5">
      <time dateTime={entry.created_at} className="px-1 text-micro whitespace-nowrap text-muted-foreground tabular-nums">{messageTime(entry.created_at)}</time>
      <QuickEmojiPicker
        onSelect={(emoji) => actions.onToggleReaction(entry.id, emoji)}
        ariaLabel={t(($) => $.comment.add_reaction)}
        align="end"
        open={reactionOpen}
        onOpenChange={setReactionOpen}
        className={buttonVariants({ variant: "ghost", size: "icon-xs", className: "text-muted-foreground" })}
      />
      {currentUserId && (
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={t(($) => $.comment.reply_action)} onClick={() => actions.onReply(entry)}>
          <CornerUpLeft />
        </Button>
      )}
      <DropdownMenu open={rowMenu.menu.open} onOpenChange={rowMenu.onOpenChange}>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={t(($) => $.comment.more_actions)} />}
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align={rowMenu.menu.point ? "start" : "end"} anchor={rowMenu.anchor} finalFocus={afterClose.finalFocus} className="w-auto min-w-44">
          <MenuActionGroups groups={menuGroups} primitives={dropdownPrimitives} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
  const floating = toolbar && (
    <div className="pointer-events-none absolute -top-4 right-0 z-10 rounded-md border bg-popover p-0.5 opacity-0 shadow-menu group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100 group-hover/message:pointer-events-auto group-hover/message:opacity-100 has-aria-expanded:pointer-events-auto has-aria-expanded:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:w-fit [@media(hover:none)]:opacity-100">
      {toolbar}
    </div>
  );

  const extras = (
    <>
      <AttachmentList attachments={entry.attachments} content={commentVisibleText(entry)} className="mt-1.5" />
      {!askedBelow && (
        <CommentReplyActions
          issueId={issueId}
          entry={entry}
          threadResolved={resolved}
          onUpdateIssue={actions.onUpdateIssue}
          onResolveToggle={actions.onResolveToggle}
        />
      )}
      <SecretNotice issueId={issueId} commentId={entry.id} className="mt-1.5" />
      <SteerReceipts issueId={issueId} entry={entry} />
      {entry.actor_type === "agent" && entry.source_task_id && <AppCallChips issueId={issueId} taskId={entry.source_task_id} />}
      {entry.actor_type === "agent" && entry.comment_type === "system" && entry.source_task_id && (
        <TaskCommentRetryButton issueId={issueId} taskId={entry.source_task_id} className="mt-2" />
      )}
      <FailedCommentRecoveryBar
        entry={entry}
        onRetry={actions.onRetryPending}
        onEdit={() => actions.onEditPending(entry)}
        onDiscard={actions.onDiscardPending}
      />
    </>
  );

  const reactionBar = !editing && !optimistic && reactions.length > 0 && (
    <ReactionBar
      reactions={reactions}
      showPicker={false}
      currentUserId={currentUserId}
      onToggle={(emoji) => actions.onToggleReaction(entry.id, emoji)}
      getActorName={getActorName}
      className="mt-1.5"
    />
  );

  const editForm = editing && (
    // The form brings the comment card's insets; the thread has its own.
    <div className="w-full [&>div]:px-0">
      <CommentEditForm issueId={issueId} entry={entry} onEdit={actions.onEdit} onDone={() => setEditing(false)} variant="reply" />
    </div>
  );

  const head = (
    <>
      {onCollapse && (
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onCollapse}>
          <ListChevronsDownUp />
          {t(($) => $.comment.resolve.collapse)}
        </Button>
      )}
      {parent && !isDeletedComment(parent) && <ReplyToQuote entry={parent} onJump={actions.onJump} />}
    </>
  );

  const draft = onResumeDraft && (
    <Button variant="ghost" size="xs" className="mt-1 text-muted-foreground" onClick={() => onResumeDraft(entry)}>
      <CornerUpLeft />
      {tc(($) => $.message.resume_draft)}
    </Button>
  );

  const deleteDialog = confirmDelete && (
    <DeleteCommentDialog onClose={() => setConfirmDelete(false)} onConfirm={() => actions.onDelete(entry.id)} hasReplies={hasReplies} />
  );

  const shell = cn("group/message relative flex min-w-0 flex-col rounded-md", highlighted && ["-mx-2 px-2 py-1", commentHighlightClass]);
  const onContextMenu = (event: React.MouseEvent) => {
    if (editing || optimistic || !shouldOpenRowMenu(event, { deferToContent: true })) return;
    rowMenu.openAtPointer(event);
  };
  const common = {
    ref: scopeRef,
    id: `comment-${entry.id}`,
    "data-comment-block": true,
    "data-comment-highlighted": highlighted ? "true" : undefined,
    "data-optimistic-status": entry.optimistic_status,
    "aria-label": tc(($) => $.message.label, { name: mine ? tc(($) => $.message.you) : name, time: messageTime(entry.created_at) }),
    onContextMenu,
  };

  if (platform && entry.comment_type !== "comment" && !entry.source_task_id) {
    return (
      <article {...common} className={cn(shell, "text-caption text-muted-foreground")}>
        {body}
        {floating}
        {extras}
        {deleteDialog}
      </article>
    );
  }

  if (person) {
    return (
      <article {...common} className={cn(shell, "items-end")}>
        {head}
        {editing ? editForm : (
          <div className="flex w-full justify-end">
            <div className={cn("min-w-0 max-w-[85%] rounded-2xl rounded-br-md bg-muted/85 px-3 py-2", pending && "opacity-70")}>
              {body}
            </div>
          </div>
        )}
        <div className="flex max-w-full flex-col items-end">{extras}</div>
        {reactionBar}
        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1.5 pr-1 text-micro text-muted-foreground empty:hidden">
          {!mine && <span className="font-medium">{name}</span>}
          {markers}
        </div>
        {floating}
        {draft}
        {deleteDialog}
      </article>
    );
  }

  return (
    <article {...common} className={shell}>
      {!bare && (
        <div className="flex min-w-0 items-center gap-2 pb-1.5">
          <ActorAvatar
            actorType={entry.actor_type}
            actorId={entry.actor_id}
            name={entry.actor_name}
            avatarUrl={entry.actor_avatar_url}
            profileRequiresDirectoryEntry
            size="sm"
            enableHoverCard
          />
          <span className="truncate text-label font-semibold">{name}</span>
          {entry.actor_type === "agent" && entry.source_task_id && <WakeupSourceChip issueId={issueId} taskId={entry.source_task_id} />}
        </div>
      )}
      {head}
      {editing ? editForm : body}
      {extras}
      {reactionBar}
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-micro text-muted-foreground empty:hidden">
        {markers}
      </div>
      {floating}
      {draft}
      {deleteDialog}
    </article>
  );
});
