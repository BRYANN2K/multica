"use client";

/**
 * The box under the thread. It is the task page's comment box, so drafts,
 * mentions, files, steering and failed sends behave as there; it adds the name
 * of who reads the message and the context of the view beside.
 */
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CommentDraftKey } from "@multica/core/issues/stores";
import { useWorkspaceId } from "@multica/core/hooks";
import { quickActionListOptions } from "@multica/core/quick-actions";
import type { AgentTask, Attachment, QuickAction, TimelineEntry } from "@multica/core/types";
import { QUICK_ACTION_SIDEBAR_LIMIT } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Plus, X } from "@multica/ui/icons";
import type { ChatLiveContext } from "../chat/components/chat-live-context";
import { CommentInput } from "../issues/components/comment-input";
import type { AnnotationComposerSlot } from "../issues/components/annotation-composer";
import { QuickActionBlockedDialog, QuickActionsMenu, useQuickActionRun } from "../issues/components/quick-actions-section";
import { agentMention } from "../projects/components/plan/plan-actions";
import { useT } from "../i18n";
import { TaskModelChip } from "../model-setting";
import { addressTo, type ChatTarget } from "./standing";

type Submit = (
  content: string,
  attachmentIds?: string[],
  suppressAgentIds?: string[],
  steerTaskIds?: string[],
  attachments?: Attachment[],
) => Promise<string | boolean>;

/** A message written while the reader talks with an agent goes into its running turn. */
const NO_RUNS: readonly AgentTask[] = [];
const steerAnyRun = (_task: AgentTask) => true;

/** What the step's workflow suggests saying; a click sends the words as they are. */
function StepReplies({ issueId, replies, onSay }: { issueId: string; replies: readonly string[]; onSay: (words: string) => Promise<unknown> }) {
  const { t } = useT("taskchat");
  const [saying, setSaying] = useState(false);
  const sending = useRef(false);
  const say = async (words: string) => {
    if (sending.current) return;
    sending.current = true;
    setSaying(true);
    try {
      await onSay(words);
    } finally {
      sending.current = false;
      setSaying(false);
    }
  };
  return (
    <div role="group" aria-label={t(($) => $.composer.replies)} className="flex min-w-0 flex-wrap items-center gap-1.5">
      {replies.map((words) => (
        <Button
          key={words}
          variant="outline"
          size="sm"
          // eslint-disable-next-line no-restricted-syntax -- a suggested reply is a pill, apart from the buttons that settle the task
          className="h-auto min-h-7 max-w-full min-w-0 rounded-full py-1 whitespace-normal"
          disabled={saying}
          onClick={() => void say(words)}
        >
          {words}
        </Button>
      ))}
      <QuickActionsMenu issueId={issueId} side="top" />
    </div>
  );
}

function QuickReplies({ issueId }: { issueId: string }) {
  const { t } = useT("taskchat");
  const wsId = useWorkspaceId();
  const { data = [] } = useQuery(quickActionListOptions(wsId));
  const actions = data.filter((action) => action.status === "active");
  const [blocked, setBlocked] = useState<QuickAction | null>(null);
  const { run, running } = useQuickActionRun(issueId, setBlocked);
  if (actions.length === 0) return null;
  return (
    <div role="group" aria-label={t(($) => $.composer.quick_actions)} className="flex min-w-0 flex-wrap items-center gap-1.5">
      {actions.slice(0, QUICK_ACTION_SIDEBAR_LIMIT).map((action) => (
        <Button
          key={action.id}
          variant="outline"
          size="sm"
          // eslint-disable-next-line no-restricted-syntax -- a suggested reply is a pill, apart from the buttons that settle the task
          className="max-w-48 min-w-0 rounded-full"
          title={action.description || undefined}
          disabled={running}
          onClick={() => void run(action)}
        >
          <span className="min-w-0 truncate">{action.name}</span>
        </Button>
      ))}
      {actions.length > QUICK_ACTION_SIDEBAR_LIMIT && <QuickActionsMenu issueId={issueId} side="top" />}
      <QuickActionBlockedDialog action={blocked} onClose={() => setBlocked(null)} />
    </div>
  );
}

export function TaskComposer({
  issueId,
  guest,
  target,
  asking,
  replyTo,
  replyRootId,
  onCancelReply,
  onSubmit,
  onSent,
  liveContext,
  annotationComposer,
  onEditAnnotation,
  replies = [],
  runs = NO_RUNS,
}: {
  issueId: string;
  guest: boolean;
  target: ChatTarget | null;
  /** The agent waits for an answer. */
  asking: boolean;
  /** Set while the box answers one comment instead of the task. */
  replyTo?: TimelineEntry;
  replyRootId?: string;
  onCancelReply: () => void;
  onSubmit: Submit;
  onSent: () => void;
  liveContext?: ChatLiveContext | null;
  annotationComposer?: AnnotationComposerSlot;
  onEditAnnotation?: (id: string) => boolean;
  /** What the step suggests saying to its agent. */
  replies?: readonly string[];
  /** The task's runs: a suggested reply enters the one in course, as a typed message does. */
  runs?: readonly AgentTask[];
}) {
  const { t } = useT("taskchat");
  const { getActorName } = useActorName();
  const name = target ? getActorName(target.type, target.id) : "";
  const replyName = replyTo ? replyTo.actor_name || getActorName(replyTo.actor_type, replyTo.actor_id) : "";
  // A reply is routed by what it answers, and a guest wakes nobody.
  const mention = target?.mention && target.usable && !replyTo && !guest
    ? agentMention({ type: target.type, id: target.id, name })
    : null;
  const address = useMemo(() => (mention ? (content: string) => addressTo(content, mention) : undefined), [mention]);
  const invitation = replyTo
    ? t(($) => $.composer.answer, { name: replyName })
    : target?.usable
      ? t(($) => (asking ? $.composer.answer : $.composer.write_to), { name })
      : t(($) => $.composer.comment);
  const say = async (words: string) => {
    const running = runs.filter((run) => run.status === "running").map((run) => run.id);
    if (await onSubmit(address ? address(words) : words, undefined, undefined, running.length > 0 ? running : undefined)) onSent();
  };
  const draftKey: CommentDraftKey = replyRootId ? `reply:${issueId}:${replyRootId}` : `new:${issueId}`;
  return (
    <div
      data-slot="task-chat-composer"
      className="flex min-w-0 flex-col gap-2"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && replyTo) onCancelReply();
      }}
    >
      {!guest &&
        !replyTo &&
        // A question waits for its own answer, and words need someone to read them.
        (replies.length > 0 && target?.usable && !asking ? (
          <StepReplies issueId={issueId} replies={replies} onSay={say} />
        ) : (
          <QuickReplies issueId={issueId} />
        ))}
      {target && !target.usable && !replyTo && !guest && (
        <p role="status" className="px-1 text-caption text-muted-foreground">
          {t(($) => $.composer.gone, { name })}
        </p>
      )}
      {replyTo && (
        <div className="flex min-w-0 items-center gap-1 px-1 text-caption text-muted-foreground">
          <span className="min-w-0 truncate">{t(($) => $.composer.replying, { name: replyName })}</span>
          <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label={t(($) => $.composer.cancel_reply)} onClick={onCancelReply}>
            <X />
          </Button>
        </div>
      )}
      <CommentInput
        key={draftKey}
        issueId={issueId}
        draftKey={draftKey}
        parentId={replyTo?.id}
        invitation={invitation}
        address={address}
        steerByDefault={steerAnyRun}
        liveContext={liveContext}
        optimistic
        onOptimisticSend={onSent}
        onSubmit={onSubmit}
        annotationComposer={annotationComposer}
        onEditAnnotation={onEditAnnotation}
        attachIcon={<Plus />}
        control={replyTo ? undefined : <TaskModelChip issueId={issueId} writesTo={target?.usable ? target : null} />}
      />
    </div>
  );
}
