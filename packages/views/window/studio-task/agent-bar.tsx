"use client";

/**
 * The agent kept at hand while the chat is folded: its last answer, the notes
 * written on the page, and a line to tell it what is wrong.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { issueDetailOptions, issueTasksOptions } from "@multica/core/issues/queries";
import { isDeletedComment } from "@multica/core/issues/comment-deletion";
import { useIsGuest } from "@multica/core/permissions";
import type { Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { agentListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { SubmitButton } from "@multica/ui/components/common/submit-button";
import { Button } from "@multica/ui/components/ui/button";
import { MessageSquare, PanelLeftOpen, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../common/actor-avatar";
import { useT } from "../../i18n";
import { useTaskWorkflow } from "../../issues/components/task-flow";
import { useIssueTimeline } from "../../issues/hooks/use-issue-timeline";
import { markdownSearchText } from "../../issues/utils/markdown-search-text";
import { agentMention } from "../../projects/components/plan/plan-actions";
import { addressTo, chatStanding } from "../../task-chat/standing";

export interface PageNotes {
  count: number;
  /** The notes as text an agent can act on. */
  markdown: () => string;
  clear: () => void;
}

/** What was typed and not sent, by task: folding the chat and back loses nothing. */
const drafts = new Map<string, string>();

export function AgentBar({
  issueId,
  notes,
  onOpenChat,
  className,
}: {
  issueId: string;
  notes?: PageNotes | null;
  onOpenChat: () => void;
  className?: string;
}) {
  const wsId = useWorkspaceId();
  const { data: issue } = useQuery(issueDetailOptions(wsId, issueId));
  return issue ? (
    <Bar key={issue.id} issue={issue} notes={notes} onOpenChat={onOpenChat} className={className} />
  ) : null;
}

function Bar({
  issue,
  notes,
  onOpenChat,
  className,
}: {
  issue: Issue;
  notes?: PageNotes | null;
  onOpenChat: () => void;
  className?: string;
}) {
  const { t } = useT("window");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const guest = useIsGuest(wsId);
  const { getActorName } = useActorName();
  const { timeline, submitComment } = useIssueTimeline(issue.id, userId);
  const { data: tasks = [] } = useQuery({ ...issueTasksOptions(issue.id), enabled: !guest });
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));
  const workflow = useTaskWorkflow(issue);
  const target = useMemo(
    () =>
      chatStanding({
        issue,
        step: workflowStep(workflow, issue.status) ?? null,
        idle: false,
        timeline,
        tasks,
        agents,
        squads,
        userId: userId ?? null,
        guest,
        asking: false,
        held: false,
      }).target,
    [issue, workflow, timeline, tasks, agents, squads, userId, guest],
  );
  const answer = useMemo(
    () => timeline.findLast((entry) => entry.type === "comment" && entry.actor_type === "agent" && !isDeletedComment(entry)),
    [timeline],
  );
  const [hidden, setHidden] = useState<string | null>(null);
  const [text, setText] = useState(() => drafts.get(issue.id) ?? "");
  const [withNotes, setWithNotes] = useState(true);
  const [sending, setSending] = useState(false);
  const write = (next: string) => {
    drafts.set(issue.id, next);
    setText(next);
  };
  const name = target ? getActorName(target.type, target.id) : "";
  const attached = !!notes?.count && withNotes;
  const sendable = !sending && (text.trim() !== "" || attached);

  const send = async () => {
    if (!sendable) return;
    const body = [text.trim(), attached ? notes!.markdown().trim() : ""].filter(Boolean).join("\n\n");
    const content =
      target?.mention && target.usable && !guest ? addressTo(body, agentMention({ type: target.type, id: target.id, name })) : body;
    // A turn of the recipient that is running takes the message, as the chat does.
    const steer = tasks.filter((task) => task.status === "running" && task.agent_id === target?.id).map((task) => task.id);
    setSending(true);
    const sent = await submitComment(content, undefined, undefined, steer.length ? steer : undefined);
    setSending(false);
    if (!sent) return;
    write("");
    if (attached) notes!.clear();
  };

  return (
    <div
      data-slot="studio-agent-bar"
      className={cn(
        "flex w-[min(34rem,calc(100%-2rem))] flex-col gap-1.5 rounded-xl border border-border bg-surface-raised p-1.5 text-foreground shadow-floating",
        className,
      )}
    >
      {answer && hidden !== answer.id && (
        <div className="flex min-w-0 items-start gap-2 px-1.5 pt-0.5">
          <p className="line-clamp-2 min-w-0 flex-1 text-caption text-muted-foreground">
            <span className="font-medium text-foreground">{getActorName(answer.actor_type, answer.actor_id)}</span>{" "}
            {markdownSearchText(answer.content ?? "")}
          </p>
          <IconButton size="icon-xs" label={t(($) => $.task.bar_hide_answer)} onClick={() => setHidden(answer.id)}>
            <X />
          </IconButton>
        </div>
      )}
      {!!notes?.count && (
        <Button
          variant={withNotes ? "secondary" : "ghost"}
          size="xs"
          aria-pressed={withNotes}
          className="self-start"
          onClick={() => setWithNotes(!withNotes)}
        >
          <MessageSquare />
          {t(($) => $.task.bar_notes, { count: notes.count })}
        </Button>
      )}
      <form
        className="flex min-w-0 items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {target && (
          <span className="flex shrink-0 pl-1">
            <ActorAvatar actorType={target.type} actorId={target.id} size="sm" profileLink={false} />
          </span>
        )}
        <input
          value={text}
          onChange={(event) => write(event.target.value)}
          aria-label={target?.usable ? t(($) => $.task.bar_tell, { name }) : t(($) => $.task.bar_comment)}
          placeholder={target?.usable ? t(($) => $.task.bar_tell, { name }) : t(($) => $.task.bar_comment)}
          className="h-8 min-w-0 flex-1 bg-transparent px-1 text-body outline-none placeholder:text-faint-foreground"
        />
        <IconButton size="icon-sm" label={t(($) => $.task.bar_reopen)} onClick={onOpenChat}>
          <PanelLeftOpen />
        </IconButton>
        <SubmitButton onClick={() => void send()} disabled={!sendable} ariaLabel={t(($) => $.task.bar_send)} />
      </form>
    </div>
  );
}
