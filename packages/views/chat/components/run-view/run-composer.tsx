"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Clock, Square } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { cn } from "@multica/ui/lib/utils";
import { api } from "@multica/core/api";
import { useCancelIssueRun, useCreateComment } from "@multica/core/issues/mutations";
import { isSteerableTask } from "@multica/core/issues/run-steering";
import type { Agent, AgentTask } from "@multica/core/types";
import { escapeMarkdownLabel } from "../../../editor/utils/escape-markdown-label";
import { useT } from "../../../i18n";
import { CHAT_COLUMN, CHAT_GUTTER } from "../chat-column";
import { ChatInput } from "../chat-input";
import { ChatModelButton } from "../chat-model-button";
import { hasEnded } from "./use-card-run";

/**
 * Writes to the agent on its card. While the run can take a message it goes in
 * without stopping it; otherwise the box says it will be read later. Either way
 * it is a comment on the card, addressed to this agent only.
 */
export function RunComposer({ issueId, task, agent, botName, cardName, onSentAfterRun }: {
  issueId: string;
  task: AgentTask;
  /** Null for an agent that is gone: its model cannot be changed. */
  agent: Agent | null;
  botName: string;
  cardName: string;
  onSentAfterRun: (commentId: string) => void;
}) {
  const { t } = useT("chat");
  const createComment = useCreateComment(issueId);
  const cancelRun = useCancelIssueRun(issueId);
  const [confirming, setConfirming] = useState(false);
  const ended = hasEnded(task);
  const steerable = isSteerableTask(task);
  const draftKey = `run:${issueId}:${task.agent_id}`;

  const send = async (text: string, attachmentIds: string[] | undefined): Promise<boolean> => {
    try {
      // Whoever the card would wake up besides this agent is left alone.
      let content = text;
      let { agents } = await api.previewCommentTriggers(issueId, content);
      if (!steerable && !agents.some((other) => other.id === task.agent_id)) {
        content = `[@${escapeMarkdownLabel(botName)}](mention://agent/${task.agent_id}) ${text}`;
        ({ agents } = await api.previewCommentTriggers(issueId, content));
      }
      const others = agents.flatMap((other) => (other.id === task.agent_id ? [] : [other.id]));
      const comment = await createComment.mutateAsync({
        content,
        attachmentIds,
        suppressAgentIds: others.length > 0 ? others : undefined,
        steerTaskIds: steerable ? [task.id] : undefined,
        optimistic: false,
      });
      if (!comment.supplements?.length) onSentAfterRun(comment.id);
      return true;
    } catch {
      toast.error(t(($) => $.input.send_failed_toast));
      return false;
    }
  };

  const stop = () =>
    cancelRun.mutate(task.id, {
      onError: () => toast.error(t(($) => $.run.stop_failed)),
      onSettled: () => setConfirming(false),
    });

  return (
    <>
      {/* Above the box and not in it: it stays readable while the message is typed. */}
      {!ended && !steerable && (
        <div role="status" className={cn(CHAT_GUTTER, "pb-2")}>
          <p className={cn(CHAT_COLUMN, "flex items-center gap-2 text-label text-muted-foreground")}>
            <Clock aria-hidden className="size-3.5 shrink-0" />
            <span className="min-w-0">{t(($) => $.run.write_after, { bot: botName })}</span>
          </p>
        </div>
      )}
      <ChatInput
        draftKeyOverride={draftKey}
        editorKeyOverride={draftKey}
        agentName={botName}
        placeholderOverride={
          ended
            ? t(($) => $.run.write_new, { bot: botName })
            : steerable
              ? t(($) => $.run.write, { bot: botName })
              : undefined
        }
        uploadEnabled
        optimisticClear
        onSend={async (content, attachmentIds, commitInput) => {
          const sent = await send(content, attachmentIds);
          if (sent) commitInput();
          return sent;
        }}
        modelControl={
          <>
            {agent && <ChatModelButton agent={agent} />}
            {!ended && (
              <IconButton
                label={t(($) => $.session_history.stop_action)}
                variant="outline"
                size="icon-sm"
                className="text-foreground"
                onClick={() => setConfirming(true)}
              >
                <Square className="size-3 fill-current" />
              </IconButton>
            )}
          </>
        }
      />
      {/* A run that ends by itself takes the question away. */}
      <AlertDialog open={confirming && !ended} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(($) => $.session_history.stop_dialog.title)}</AlertDialogTitle>
            <AlertDialogDescription>{cardName}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t(($) => $.session_history.stop_dialog.cancel)}</AlertDialogCancel>
            <AlertDialogAction
              onClick={stop}
              disabled={cancelRun.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {cancelRun.isPending ? t(($) => $.session_history.stop_dialog.confirming) : t(($) => $.session_history.stop_dialog.confirm)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
