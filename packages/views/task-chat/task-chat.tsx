"use client";

/**
 * A task as one conversation: its comments, runs, questions, steps and
 * verdicts in the order they happened, and the box to answer. It mounts in any
 * column, narrow beside a view or alone at full width.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { collectDeliverableFiles } from "@multica/core/attachments/deliverables";
import { useAuthStore } from "@multica/core/auth";
import { issueVerdictsOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { subIssueCreateDefaults } from "@multica/core/issues";
import { issueDetailOptions, issueTasksOptions, useIssueRealtimeFallbackPolling } from "@multica/core/issues/queries";
import { useIssueReadState } from "@multica/core/issues/read-state";
import { useCommentBodyFoldStore, useCommentComposerStore, useCommentDraftStore } from "@multica/core/issues/stores";
import { usePendingCommentsStore } from "@multica/core/issues/stores/pending-comments-store";
import { selectExpandedResolved, useResolvedExpandStore } from "@multica/core/issues/stores/resolved-expand-store";
import { selectPinnedComments } from "@multica/core/issues/pinned-comments";
import { isDeletedComment } from "@multica/core/issues/comment-deletion";
import { useModalStore } from "@multica/core/modals";
import { useIsGuest } from "@multica/core/permissions";
import type { FactoryStep, Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { agentListOptions, memberListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { cn } from "@multica/ui/lib/utils";
import { CHAT_COLUMN } from "../chat/components/chat-column";
import type { ChatLiveContext } from "../chat/components/chat-live-context";
import { ChatVirtualList, type ChatListHandle } from "../chat/components/chat-virtual-list";
import { JumpToLiveEndButton, useJumpToLiveEnd } from "../chat/components/jump-to-live-end";
import { LIVE_END_ROW_ATTR, useStickToBottom } from "../chat/components/stick-to-bottom";
import { IssueAppRequests } from "../common/app-requests";
import { ImageThumbnailsProvider } from "../editor";
import { ImageReplyContext, ReplyComposer, useImageReply } from "../editor/image-reply";
import { useIssueActions } from "../issues/actions";
import { AgentQuestionBody, commentQuestion, isOpenQuestion } from "../issues/components/agent-question-card";
import { AttachmentVersionsProvider } from "../issues/components/deliverables/attachment-versions";
import { composerFocusFor } from "../issues/components/composer-focus";
import { FindBar } from "../issues/components/find-bar";
import { issueTimelineIndex, type IssueTimelineIndex } from "../issues/components/issue-timeline-index";
import { PinnedComments } from "../issues/components/pinned-comments";
import { CommentsFoldBar, ResolvedThreadBar } from "../issues/components/resolved-thread-bar";
import { HoldNotice, useTaskHold, useTaskWorkflow } from "../issues/components/task-flow";
import { useCommentAnnotations } from "../issues/components/use-comment-annotations";
import { SendBackDialog } from "../issues/components/window/send-back";
import { CurrentIssueRenderContextProvider } from "../issues/current-issue-render-context";
import { useInPageFind } from "../issues/hooks/use-in-page-find";
import { useIssueTimeline } from "../issues/hooks/use-issue-timeline";
import { useMarkIssueInboxReadWhileViewing } from "../issues/hooks/use-mark-issue-inbox-read-while-viewing";
import { useMarkIssueReadWhileViewing } from "../issues/hooks/use-mark-issue-read-while-viewing";
import { useNewCommentsWhileAway } from "../issues/hooks/use-new-comments-while-away";
import { markdownSearchText } from "../issues/utils/markdown-search-text";
import { workflowHistory } from "../issues/utils/workflow-history";
import { useScrollToEnd } from "../layout/page-scroll-keys";
import { LoadError } from "../layout/load-error";
import { useT } from "../i18n";
import { ChatComment, type CommentActions } from "./chat-comment";
import { ChatHeader } from "./chat-header";
import { DecisionCard, UnmergedCard } from "./decision-card";
import { RunTurn } from "./run-turn";
import { chatStanding } from "./standing";
import { StepLine, StepTitle, VerdictRow } from "./step-rows";
import { TaskComposer } from "./task-composer";
import { layoutThread, threadRows, type TaskStep, type ThreadRow } from "./thread-model";

export interface TaskChatProps {
  /** The task, by id. */
  issueId: string;
  /** What is selected in the view beside: shown as a pill and sent as one link line. */
  liveContext?: ChatLiveContext | null;
  /** A step of the thread was clicked, so the view beside can follow. */
  onStepSelect?: (step: TaskStep) => void;
  /** The step the view beside shows. */
  selectedStepId?: string | null;
  /** A comment to land on, as a link to a comment does. */
  highlightCommentId?: string;
  /** Bump to land on the same comment again. */
  highlightRequestToken?: number;
  /** More header controls, such as the frame's full-width toggle. */
  headerActions?: ReactNode;
  /** The step the view beside looks back at: the thread opens it and comes to it. */
  lookedStepKey?: string | null;
  /** Said over the thread, such as the way back from a step looked at. */
  banner?: ReactNode;
  /** Where the task's own page is, when the surface around the chat has taken its address. */
  taskHref?: string;
  className?: string;
}

const NO_TASKS: never[] = [];
const NO_VERDICTS: never[] = [];
/** The reading column, in a narrow pane and alone at full width. */
const COLUMN = cn(CHAT_COLUMN, "[--chat-column-max:var(--content-max-width,47.5rem)]");
const HIGHLIGHT_MS = 2000;

export function TaskChat(props: TaskChatProps) {
  const { t } = useT("taskchat");
  const wsId = useWorkspaceId();
  const query = useQuery(issueDetailOptions(wsId, props.issueId));
  const read = useIssueReadState(wsId, props.issueId, query);
  if (query.data) return <Conversation key={query.data.id} {...props} issue={query.data} />;
  return (
    <section aria-label={t(($) => $.label)} className={cn("flex h-full min-h-0 min-w-0 flex-col", props.className)}>
      {read.loadFailed || read.notFound ? (
        <LoadError title={t(($) => (read.notFound ? $.not_found : $.load_failed))} onRetry={read.retry} isRetrying={read.isRetrying} compact />
      ) : (
        <div aria-busy="true" className={cn(COLUMN, "flex flex-col gap-3 p-4")}>
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-2/3 self-end" />
        </div>
      )}
    </section>
  );
}

type ListRow = { key: string; kind: "message"; row: ThreadRow };

function Conversation({
  issue,
  liveContext,
  onStepSelect,
  selectedStepId,
  highlightCommentId,
  highlightRequestToken,
  headerActions,
  lookedStepKey,
  banner,
  taskHref,
  className,
}: TaskChatProps & { issue: Issue }) {
  const { t } = useT("taskchat");
  const { t: ti } = useT("issues");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const guest = useIsGuest(wsId);
  const { data: members = [] } = useQuery(memberListOptions(wsId));
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));
  const role = members.find((member) => member.user_id === userId)?.role;
  const canModerate = role === "owner" || role === "admin";
  const { getActorName } = useActorName();

  const timelineState = useIssueTimeline(issue.id, userId, highlightCommentId);
  const { timeline, loading, submitComment, submitReply } = timelineState;
  const { data: fetchedTasks } = useQuery({ ...issueTasksOptions(issue.id), enabled: !guest });
  // A disabled observer can still return what a member loaded before.
  const tasks = guest ? undefined : fetchedTasks;
  useIssueRealtimeFallbackPolling(wsId, issue.id, !guest);
  const { data: verdictData } = useQuery({ ...issueVerdictsOptions(wsId, issue.id), enabled: !guest });
  const verdicts = (guest ? undefined : verdictData?.verdicts) ?? NO_VERDICTS;
  const workflow = useTaskWorkflow(issue);
  const held = !!useTaskHold(wsId, issue.id);
  const { categoryOf } = useIssueStatuses(wsId);

  const previousIndex = useRef<IssueTimelineIndex | null>(null);
  const index = useMemo(() => {
    const next = issueTimelineIndex(timeline, tasks, previousIndex.current);
    previousIndex.current = next;
    return next;
  }, [timeline, tasks]);
  const visits = useMemo(() => workflowHistory({ issue, timeline, tasks }, Date.now()).visits, [issue, timeline, tasks]);
  const layout = useMemo(() => layoutThread(index, visits, issue.status, verdicts), [index, visits, issue.status, verdicts]);

  const [openSteps, setOpenSteps] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const openThreads = useResolvedExpandStore(selectExpandedResolved(issue.id));
  const setThreadOpen = useResolvedExpandStore((s) => s.setExpanded);
  const rows = useMemo(
    () => threadRows(layout, (step) => openSteps.get(step.id) ?? false, openThreads),
    [layout, openSteps, openThreads],
  );
  const data = useMemo<ListRow[]>(() => rows.map((row) => ({ key: row.key, kind: "message", row })), [rows]);

  const comments = useMemo(
    () => index.displayTimeline.filter((entry) => entry.type === "comment" && !isDeletedComment(entry)),
    [index],
  );
  const asked = useMemo(() => comments.findLast(isOpenQuestion) ?? null, [comments]);
  const closed = ["done", "closed"].includes(categoryOf(issue.status)) || issue.status === "backlog";
  const step = workflowStep(workflow, issue.status) ?? null;
  // It walks the whole history to find the last agent: not on every keystroke.
  const standing = useMemo(
    () => chatStanding({
      issue,
      step,
      idle: closed,
      timeline,
      tasks: tasks ?? NO_TASKS,
      agents,
      squads,
      userId: userId ?? null,
      guest,
      asking: !!asked,
      held,
    }),
    [issue, step, closed, timeline, tasks, agents, squads, userId, guest, asked, held],
  );

  // --- Scrolling: the chat's own list and follow rule ---
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const listRef = useRef<ChatListHandle>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinToLiveEnd = useCallback(() => listRef.current?.scrollToEnd(), []);
  const stick = useStickToBottom(scroller, pinToLiveEnd, true, `task-chat:${issue.id}`);
  const last = data.at(-1);
  const jump = useJumpToLiveEnd(scroller, pinToLiveEnd, {
    enabled: stick.hasReachedLiveEnd,
    tailKey: last?.key ?? null,
    tailIsReply: last?.row.kind === "comment" && last.row.entry.actor_type === "agent",
  });
  const goToEnd = useCallback(() => {
    stick.engage();
    jump.jump();
  }, [stick, jump]);
  useScrollToEnd(scroller, goToEnd);
  const newComments = useNewCommentsWhileAway(timeline, { ready: !loading, away: jump.visible, userId, resetKey: issue.id });
  useMarkIssueReadWhileViewing(wsId, issue.id);
  useMarkIssueInboxReadWhileViewing(wsId, issue.id);

  // A step that ends while someone reads above stays open under their eyes.
  const currentStepId = layout.steps.at(-1)!.step.id;
  const previousStepId = useRef(currentStepId);
  useEffect(() => {
    const previous = previousStepId.current;
    previousStepId.current = currentStepId;
    if (previous === currentStepId || stick.isReaderAtLiveEnd()) return;
    setOpenSteps((open) => new Map(open).set(previous, true));
  }, [currentStepId, stick]);

  // --- Landing on a comment: a link, a quote, a pinned row, a search match ---
  const [pending, setPending] = useState<{ id: string; flash: boolean } | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const reveal = useCallback(
    (id: string, { flash = true }: { flash?: boolean } = {}) => {
      const place = layoutRef.current.places.get(id);
      if (!place) return;
      setOpenSteps((open) => new Map(open).set(place.stepId, true));
      if (place.rootId && layoutRef.current.resolutions.has(place.rootId)) setThreadOpen(issue.id, place.rootId, true);
      useCommentBodyFoldStore.getState().expand(id, { instant: true });
      setPending({ id, flash });
    },
    [issue.id, setThreadOpen],
  );
  useEffect(() => {
    if (!pending || !scroller) return;
    const key = layout.places.get(pending.id)?.key;
    const at = data.findIndex((item) => item.key === key);
    if (at < 0) return;
    setPending(null);
    stick.disengage();
    stick.runExplicitScroll(() => listRef.current?.scrollToIndex({ index: at, align: "center" }));
    if (pending.flash) setHighlighted(pending.id);
  }, [pending, data, layout, scroller, stick]);
  useEffect(() => {
    if (!highlighted) return;
    const timer = window.setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlighted]);
  const landed = useRef("");
  useEffect(() => {
    const request = `${highlightCommentId}:${highlightRequestToken ?? 0}`;
    if (!highlightCommentId || landed.current === request || !layout.places.has(highlightCommentId) || !stick.hasReachedLiveEnd) return;
    landed.current = request;
    reveal(highlightCommentId);
  }, [highlightCommentId, highlightRequestToken, layout, reveal, stick.hasReachedLiveEnd]);

  // --- Find in this task, through folded steps too ---
  const findUnits = useMemo(
    () => comments.map((entry) => ({ key: entry.id, text: markdownSearchText(entry.content ?? "").toLowerCase() })),
    [comments],
  );
  const getFindUnits = useCallback(() => findUnits, [findUnits]);
  const revealUnit = useCallback(
    (unit: { key: string }, done: () => void) => {
      reveal(unit.key, { flash: false });
      let frame = 0;
      let tries = 0;
      const wait = () => {
        if (contentRef.current?.querySelector(`[data-find-unit="${unit.key}"]`) || ++tries > 30) done();
        else frame = requestAnimationFrame(wait);
      };
      frame = requestAnimationFrame(wait);
      return () => cancelAnimationFrame(frame);
    },
    [reveal],
  );
  const find = useInPageFind({
    container: scroller,
    contentKey: data.length,
    virtual: { root: () => contentRef.current, units: getFindUnits, reveal: revealUnit },
    onRevealCollapsed: (id) => useCommentBodyFoldStore.getState().expand(id, { instant: true }),
  });

  // --- The box: a task comment, or a reply to one message ---
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const replyTo = replyingTo ? comments.find((entry) => entry.id === replyingTo) : undefined;
  const replyRootId = replyTo ? layout.places.get(replyTo.id)?.rootId : undefined;
  const draftKey = replyRootId ? (`reply:${issue.id}:${replyRootId}` as const) : (`new:${issue.id}` as const);
  const sources = useMemo(
    () => comments.map((entry) => ({
      id: entry.id,
      name: entry.actor_name || getActorName(entry.actor_type, entry.actor_id),
      revision: entry.revision,
    })),
    [comments, getActorName],
  );
  const annotation = useCommentAnnotations({
    issueId: issue.id,
    draftKey,
    sources,
    enabled: !!userId,
    onRevealCollapsed: (id) => useCommentBodyFoldStore.getState().expand(id, { instant: true }),
  });

  // --- What a message can do, all through the task page's mutations ---
  const issueActions = useIssueActions(issue);
  const openModal = useModalStore((s) => s.open);
  const actionsRef = useRef({ timelineState, issueActions, reveal });
  actionsRef.current = { timelineState, issueActions, reveal };
  const actions = useMemo<CommentActions>(() => {
    const now = () => actionsRef.current;
    return {
      onEdit: (...args) => now().timelineState.editComment(...args),
      onDelete: (id) => void now().timelineState.deleteComment(id),
      onToggleReaction: (id, emoji) => void now().timelineState.toggleReaction(id, emoji),
      onResolveToggle: (id, resolved) => {
        const rootId = layoutRef.current.places.get(id)?.rootId ?? id;
        setThreadOpen(issue.id, rootId, false);
        void now().timelineState.toggleResolveComment(id, resolved);
      },
      onPinToggle: guest ? undefined : (id, pinned) => void now().timelineState.togglePinComment(id, pinned),
      onCreateSubIssue: guest
        ? undefined
        : (commentId, prompt) => openModal("create-issue", {
          ...subIssueCreateDefaults(issue),
          anchor_comment_id: commentId,
          ...(prompt ? { initial_description: prompt } : {}),
        }),
      onUpdateIssue: guest ? undefined : (updates, options) => now().issueActions.updateField(updates, options),
      onCopyLink: (id) => void now().issueActions.copyCommentLink(id),
      onJump: (id) => now().reveal(id),
      onReply: (entry) => {
        setReplyingTo(entry.id);
        // The box remounts on the thread's draft; focus it once it is there.
        requestAnimationFrame(() => composerFocusFor(issue.id)?.());
      },
      onRetryPending: (id) => void now().timelineState.retryPendingComment(id),
      onEditPending: (entry) => {
        setReplyingTo(entry.parent_id ?? null);
        now().timelineState.editPendingComment(entry.id);
      },
      onDiscardPending: (id) => now().timelineState.discardPendingComment(id),
    };
  }, [guest, issue, openModal, setThreadOpen]);

  const send = useCallback(
    (...[content, attachmentIds, suppress, steer, attachments]: Parameters<typeof submitComment>) =>
      replyTo
        ? submitReply(replyTo.id, content, attachmentIds, suppress, steer, attachments)
        : submitComment(content, attachmentIds, suppress, steer, attachments),
    [replyTo, submitComment, submitReply],
  );
  const imageReply = useImageReply();
  const imageLayout = useCommentComposerStore((s) => s.imageLayout);
  const files = useMemo(() => collectDeliverableFiles(comments), [comments]);
  const onSent = useCallback(() => {
    imageReply.dismiss.current?.();
    setReplyingTo(null);
    const sent = usePendingCommentsStore.getState().byIssue[issue.id]?.at(-1);
    if (sent) useCommentBodyFoldStore.getState().expand(sent.clientId, { instant: true });
    goToEnd();
  }, [issue.id, goToEnd, imageReply]);

  // The threads with a half-written reply, here or on the task page.
  const drafted = useCommentDraftStore((s) =>
    Object.keys(s.drafts).filter((key) => key.startsWith(`reply:${issue.id}:`) && s.drafts[key as `reply:${string}:${string}`]?.content.trim()).sort().join(" "));
  const pinned = useMemo(() => selectPinnedComments(index.normalizedTimeline), [index]);
  const answered = useMemo(() => new Set(comments.flatMap((entry) => entry.parent_id ?? [])), [comments]);

  // --- A step looked at from beside: open it and bring its line into view ---
  const looked = lookedStepKey ? layout.steps.findLast(({ step }) => !step.current && step.statusKey === lookedStepKey)?.step : undefined;
  const lookedId = looked?.id;
  const [seek, setSeek] = useState<string | null>(null);
  const soughtFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (soughtFor.current === lookedId) return;
    const before = soughtFor.current;
    soughtFor.current = lookedId;
    if (lookedId) {
      setOpenSteps((open) => new Map(open).set(lookedId, true));
      setSeek(lookedId);
    } else if (before) goToEnd();
  }, [lookedId, goToEnd]);
  useEffect(() => {
    if (!seek || !scroller) return;
    const at = data.findIndex((item) => item.row.kind === "step" && item.row.step.id === seek);
    if (at < 0) return;
    setSeek(null);
    stick.disengage();
    stick.runExplicitScroll(() => listRef.current?.scrollToIndex({ index: at, align: "start" }));
  }, [seek, data, scroller, stick]);

  const selectStep = (step: TaskStep) => {
    if (!step.current) setOpenSteps((open) => new Map(open).set(step.id, !(open.get(step.id) ?? false)));
    onStepSelect?.(step);
  };

  const comment = (row: Extract<ThreadRow, { kind: "comment" }>, bare = false) => (
    <ChatComment
      issueId={issue.id}
      entry={row.entry}
      parent={row.parent}
      actions={actions}
      currentUserId={userId}
      canModerate={canModerate}
      bare={bare}
      askedBelow={!guest && row.entry.id === asked?.id}
      highlighted={highlighted === row.entry.id}
      hasReplies={answered.has(row.entry.id)}
      onCollapse={row.collapsible ? () => setThreadOpen(issue.id, row.entry.id, false) : undefined}
      onResumeDraft={row.entry.id !== replyRootId && drafted.includes(`reply:${issue.id}:${row.entry.id}`) ? actions.onReply : undefined}
      key={row.entry.id}
    />
  );

  const renderRow = (row: ThreadRow) => {
    switch (row.kind) {
      case "step":
        return <StepLine step={row.step} workflow={workflow} open={row.open} userId={userId} selected={(selectedStepId ?? lookedId) === row.step.id} onClick={() => selectStep(row.step)} />;
      case "now":
        return <StepTitle step={row.step} workflow={workflow} selected={(selectedStepId ?? lookedId) === row.step.id} onClick={() => selectStep(row.step)} />;
      case "empty":
        return <p className="px-1.5 text-caption text-muted-foreground">{t(($) => $.step.empty)}</p>;
      case "resolved":
        return <ResolvedThreadBar entry={row.root} replies={row.replies} onExpand={() => setThreadOpen(issue.id, row.root.id, true)} />;
      case "replies-fold":
        return <CommentsFoldBar replies={row.replies} onExpand={() => setThreadOpen(issue.id, row.root.id, true)} />;
      case "verdicts":
        return <VerdictRow authorType={row.authorType} authorId={row.authorId} verdicts={row.verdicts} />;
      case "run":
        return <RunTurn run={row.run} canRun={!guest} />;
      case "comment":
        return row.run ? <RunTurn run={row.run} canRun={!guest}>{comment(row, true)}</RunTurn> : comment(row);
    }
  };

  const question = asked ? commentQuestion(asked) : null;
  // A passed step is only read: what settles the present one waits for the way back.
  const settles = !guest && !lookedStepKey;
  const footer = (
    <div className={cn(COLUMN, "flex flex-col gap-3 px-4 pt-3 pb-3")} {...{ [LIVE_END_ROW_ATTR]: "" }}>
      {asked && question && settles && (
        <div data-slot="task-chat-question" className="[&_[data-testid=agent-question-card]]:mt-0 [&_[data-testid=agent-question-card]]:border-warning/50">
          <AgentQuestionBody issueId={issue.id} entry={asked} question={{ ...question, text: "" }} stackWhenRoomy />
        </div>
      )}
      {!guest && <HoldNotice issue={issue} />}
      {settles && standing.mine && !held && <DecisionCard issue={issue} workflow={workflow} been={visits.flatMap((visit) => visit.status ?? [])} />}
      {settles && categoryOf(issue.status) === "done" && <UnmergedCard issue={issue} />}
      <IssueAppRequests issueId={issue.id} />
    </div>
  );

  return (
    <CurrentIssueRenderContextProvider value={{ id: issue.id, identifier: issue.identifier }}>
      <ImageReplyContext value={{ ...imageReply, issue: issue.identifier, focus: () => composerFocusFor(issue.id)?.() }}>
        <ImageThumbnailsProvider enabled={imageLayout === "thumbnails"}>
        <AttachmentVersionsProvider files={files}>
        <section
          aria-label={t(($) => $.label_named, { title: issue.title })}
          data-slot="task-chat"
          data-comment-images={imageLayout}
          className={cn("@container relative flex h-full min-h-0 min-w-0 flex-col", className)}
        >
          <ChatHeader issue={issue} standing={standing} onFind={find.openFind} actions={headerActions} taskHref={taskHref} />
          {banner}
          {find.open && <FindBar find={find} className="absolute top-12 right-3 z-20" placeholder={t(($) => $.header.search)} />}
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <div
              ref={setScroller}
              data-tab-scroll-root
              // The list is not a tab stop itself: its messages and buttons are.
              className={cn("min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]", !stick.hasReachedLiveEnd && "invisible")}
            >
              {/* A short thread sits by the box, as a conversation does. */}
              {scroller && (
                <div ref={contentRef} {...annotation.captureProps} role="feed" aria-busy={loading} aria-label={t(($) => $.label)} className="flex min-h-full flex-col justify-end">
                  <div ref={annotation.cardRef}>
                    <ChatVirtualList
                      ref={listRef}
                      scroller={scroller}
                      data={data}
                      following={stick.following}
                      canJump={stick.canJump}
                      onHeightChange={stick.onContentHeightChanged}
                      header={
                        <div className={cn(COLUMN, "px-4 empty:hidden")}>
                          {timelineState.error ? (
                            <LoadError title={ti(($) => $.timeline.load_failed)} onRetry={timelineState.refetch} isRetrying={timelineState.fetching} compact />
                          ) : null}
                          {pinned.length > 0 && <div className="pb-2 [&>*]:mt-0"><PinnedComments comments={pinned} onJump={reveal} /></div>}
                        </div>
                      }
                      footer={footer}
                      itemContent={(_, { row }) => (
                        <div
                          data-row={row.kind}
                          className={cn(COLUMN, "px-4", row.kind === "step" ? "pb-px" : row.kind === "now" ? "pt-2 pb-2" : "pb-4")}
                        >
                          {renderRow(row)}
                        </div>
                      )}
                    />
                  </div>
                </div>
              )}
              {annotation.popup}
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center">
              {jump.visible && <JumpToLiveEndButton hasNewReply={jump.hasNewReply || newComments.ids.length > 0} onClick={goToEnd} />}
            </div>
          </div>
          <div className={cn(COLUMN, "shrink-0 px-3 pb-3")}>
            <ReplyComposer reply={imageReply}>
              <TaskComposer
                issueId={issue.id}
                guest={guest}
                target={standing.target}
                asking={!!asked}
                replyTo={replyTo}
                replyRootId={replyRootId}
                onCancelReply={() => setReplyingTo(null)}
                onSubmit={send}
                onSent={onSent}
                liveContext={liveContext}
                annotationComposer={annotation.composer}
                onEditAnnotation={(id) => annotation.editAnnotation(id, true)}
                replies={closed ? undefined : (step as FactoryStep | null)?.replies}
                runs={tasks}
              />
            </ReplyComposer>
          </div>
          {!guest && <SendBackDialog issue={issue} />}
        </section>
        </AttachmentVersionsProvider>
        </ImageThumbnailsProvider>
      </ImageReplyContext>
    </CurrentIssueRenderContextProvider>
  );
}
