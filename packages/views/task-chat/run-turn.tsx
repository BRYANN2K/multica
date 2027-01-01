"use client";

/**
 * One run in the thread: the agent's light and name, what it did as the chat's
 * tool lines, and its answer under them.
 */
import { memo, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { dispatchReasonCode } from "@multica/core/api";
import { useTaskMessages } from "@multica/core/chat/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { useRetryIssueRun } from "@multica/core/issues/mutations";
import { isHeldRun } from "@multica/core/run-verification";
import type { AgentTask } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { useReducedMotion } from "@multica/core/appearance";
import { Button } from "@multica/ui/components/ui/button";
import { RotateCcw } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { failureNeedsAction, runOutcomeLabel } from "../agents/components/tabs/task-failure";
import { ThinkingStepRow, useThinkingStepLabels } from "../chat/components/chat-thinking-stream";
import { StepIcon } from "../chat/components/run-view/run-step";
import { useDurationText } from "../chat/components/run-view/run-text";
import { buildThinkingEntries, type ThinkingStepEntry } from "../chat/lib/thinking-steps";
import { ActorAvatar } from "../common/actor-avatar";
import { buildTimeline } from "../common/task-transcript/build-timeline";
import { redactSecrets } from "../common/task-transcript/redact";
import { useTraceIssueLabels } from "../common/task-transcript/use-trace-issue-labels";
import { ReadonlyContent } from "../editor";
import { AppCallChips } from "../issues/components/app-call-chips";
import { commentRunOutput, isActiveCommentRun, type CommentRun } from "../issues/components/comment-runs";
import { CommentRunLogButton, RunStopControl } from "../issues/components/inline-comment-run";
import { SwitchQueuedAgentPicker } from "../issues/components/switch-queued-agent-picker";
import { WakeupSourceChip } from "../issues/components/wakeup-source-chip";
import { HeldRunVerifyButton, useHeldRun } from "../run-verification/held-run";
import { useT } from "../i18n";

/** Tool lines shown before "earlier steps": more while the run is being watched. */
const LIVE_LINES = 6;
const SETTLED_LINES = 3;

/** The lines that say what the agent did: tools and errors, not its thoughts. */
const isToolLine = (entry: ThinkingStepEntry) =>
  entry.kind === "error" || entry.kind === "search" || (entry.kind === "step" && entry.fullThinkingText === undefined);

function useRunStatus(task: AgentTask, held: string | undefined): { text: string; tone: string; shimmer: boolean } {
  const { t } = useT("taskchat");
  const { t: tc } = useT("chat");
  const { t: ti } = useT("issues");
  const { t: ta } = useT("agents");
  const duration = useDurationText();
  const quiet = "text-muted-foreground";
  if (held) return { text: held, tone: quiet, shimmer: false };
  if (task.status === "running") return { text: t(($) => $.run.working), tone: quiet, shimmer: true };
  if (task.status === "dispatched") return { text: ti(($) => $.inline_run.starting), tone: quiet, shimmer: false };
  if (task.status === "waiting_local_directory") return { text: ti(($) => $.inline_run.waiting_directory), tone: quiet, shimmer: false };
  if (task.status === "queued" || task.status === "deferred") return { text: t(($) => $.run.queued), tone: quiet, shimmer: false };
  if (task.status === "failed" || task.status === "cancelled") {
    return {
      text: runOutcomeLabel(task, ta) ?? t(($) => $.run.stopped),
      tone: task.status === "failed" ? "text-destructive" : quiet,
      shimmer: false,
    };
  }
  const start = Date.parse(task.started_at ?? task.created_at);
  const end = Date.parse(task.completed_at ?? "");
  return {
    text: Number.isFinite(end - start)
      ? tc(($) => $.message_list.thinking.worked_for, { elapsed: duration(end - start) })
      : "",
    tone: quiet,
    shimmer: false,
  };
}

export const RunTurn = memo(function RunTurn({
  run,
  canRun,
  children,
}: {
  run: CommentRun;
  /** False for a guest, who neither stops nor retries runs. */
  canRun: boolean;
  /** The run's answer. */
  children?: ReactNode;
}) {
  const { t } = useT("taskchat");
  const { t: tc } = useT("chat");
  const { t: ti } = useT("issues");
  const { getActorName } = useActorName();
  const reduceMotion = useReducedMotion();
  const { task, hasReply } = run;
  const active = isActiveCommentRun(task);
  const running = task.status === "running";
  const name = getActorName("agent", task.agent_id);
  const held = useHeldRun(task);
  const status = useRunStatus(task, held?.label);
  const retry = useRetryIssueRun(task.issue_id);
  // Queued runs have no log yet.
  const started = !!task.started_at;
  const { data } = useTaskMessages(task, running, started);
  const items = useMemo(() => buildTimeline(data ?? []), [data]);
  const formatText = useTraceIssueLabels(useWorkspaceId(), task.issue_id, items, started);
  const labels = useThinkingStepLabels();
  const entries = useMemo(() => buildThinkingEntries(items, labels).entries.filter(isToolLine), [items, labels]);
  const [all, setAll] = useState(false);
  const limit = running ? LIVE_LINES : SETTLED_LINES;
  const hidden = all ? 0 : Math.max(0, entries.length - limit);
  // What the agent said last, while it has not answered yet.
  const said = useMemo(() => {
    if (!running || hasReply) return null;
    const text = items.findLast((item) => item.type === "text" && item.content?.trim())?.content;
    return text ? redactSecrets(formatText(text)) : null;
  }, [running, hasReply, items, formatText]);
  const output = !hasReply ? commentRunOutput(task) : null;
  const ended = task.status === "failed" || task.status === "cancelled";
  const rawError = ended && failureNeedsAction(task) && task.error?.trim() ? redactSecrets(task.error.trim()) : null;

  return (
    <section aria-label={t(($) => $.run.label, { name })} data-run-id={task.id} className="group/run flex min-w-0 flex-col gap-2">
      <div className="flex min-h-6 min-w-0 items-center gap-2">
        <ActorAvatar actorType="agent" actorId={task.agent_id} size="sm" enableHoverCard showStatusDot={active} />
        <span className="max-w-1/2 shrink-0 truncate text-label font-semibold">{name}</span>
        <span
          role={active ? "status" : undefined}
          className={cn("min-w-0 truncate text-caption tabular-nums", status.tone, status.shimmer && !reduceMotion && "chat-think__shimmer")}
          data-text={status.shimmer && !reduceMotion ? status.text : undefined}
        >
          {status.text}
        </span>
        <WakeupSourceChip issueId={task.issue_id} taskId={task.id} />
        <span className="ml-auto flex shrink-0 items-center">
          {task.status === "queued" && canRun && <SwitchQueuedAgentPicker task={task} issueId={task.issue_id} variant="button" compactOnNarrow />}
          {held?.mine && isHeldRun(task) && <HeldRunVerifyButton taskId={task.id} />}
          {started && (
            <span className="flex opacity-0 group-focus-within/run:opacity-100 group-hover/run:opacity-100 has-aria-expanded:opacity-100 [@media(hover:none)]:opacity-100">
              <CommentRunLogButton run={run} />
            </span>
          )}
          {active && canRun && <RunStopControl task={task} />}
        </span>
      </div>
      {entries.length > 0 && (
        // Lines apart, each with the mark of its kind: no rail between them.
        <ol className="chat-think m-0 list-none text-caption [&>li]:before:hidden [&>li:last-child]:pb-0" aria-live={running ? "polite" : undefined}>
          {hidden > 0 && (
            <li className="chat-think__item">
              <span aria-hidden className="grid h-5 w-4 place-items-center"><span className="chat-think__dot" /></span>
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => setAll(true)}
                  className="cursor-pointer rounded-xs text-caption text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
                >
                  {tc(($) => $.message_list.thinking.earlier_steps, { count: hidden })}
                </button>
              </div>
            </li>
          )}
          {entries.slice(hidden).map((entry) => (
            <ThinkingStepRow
              key={entry.key}
              entry={entry}
              isActive={running && (entry.kind === "search" || entry.kind === "step") && entry.running}
              isLiveArrival={false}
              reduceMotion={reduceMotion}
              phase={running ? "streaming" : "settled"}
              icon={entry.kind === "step" && entry.call ? <StepIcon step={entry.call} /> : undefined}
              pending={<span className="text-micro leading-5 whitespace-nowrap text-muted-foreground">{t(($) => $.run.in_progress)}</span>}
            />
          ))}
        </ol>
      )}
      {said && <div className="text-body"><ReadonlyContent content={said} /></div>}
      {output && <div className="text-body" data-find-unit={`run-${task.id}`}><ReadonlyContent content={redactSecrets(output)} /></div>}
      {rawError && (
        <p className="line-clamp-4 rounded-md border bg-muted/50 px-2 py-1.5 font-mono text-caption break-words whitespace-pre-wrap text-muted-foreground">
          {rawError}
        </p>
      )}
      {ended && !hasReply && canRun && (
        <Button
          size="xs"
          variant="outline"
          className="w-fit"
          disabled={retry.isPending || retry.isSuccess}
          // The row can scroll out of the list before the answer comes.
          onClick={() => void retry.mutateAsync(task.id).catch((error: unknown) => toast.error(
            dispatchReasonCode(error) === "invocation_not_allowed" ? ti(($) => $.execution_log.retry_blocked) : ti(($) => $.execution_log.retry_failed),
          ))}
        >
          <RotateCcw />
          {ti(($) => $.execution_log.retry_task_tooltip)}
        </Button>
      )}
      {!hasReply && <AppCallChips issueId={task.issue_id} taskId={task.id} />}
      {children}
    </section>
  );
});

/** Runs that ended with nothing to say, on one line. */
export function QuietRuns({ runs }: { runs: CommentRun[] }) {
  const { t } = useT("taskchat");
  const { getActorName } = useActorName();
  const first = runs[0]!.task;
  return (
    <div className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
      <ActorAvatar actorType="agent" actorId={first.agent_id} size="xs" />
      <span className="min-w-0 truncate">
        {runs.length === 1
          ? t(($) => $.run.quiet_single, { name: getActorName("agent", first.agent_id) })
          : t(($) => $.run.quiet_several, { count: runs.length })}
      </span>
      <span className="ml-auto flex shrink-0 items-center">
        <CommentRunLogButton run={runs.at(-1)!} />
      </span>
    </div>
  );
}
