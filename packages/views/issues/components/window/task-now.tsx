"use client";

import { useMemo } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useTaskMessages } from "@multica/core/chat/queries";
import type { AgentTask, Attachment } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../../common/actor-avatar";
import { buildTimeline, type TimelineItem } from "../../../common/task-transcript/build-timeline";
import { redactSecrets } from "../../../common/task-transcript/redact";
import { resolveToolCallEvent, toolCallEventSummary, toolCallText } from "../../../common/task-transcript/tool-call-semantics";
import { traceEventSummary, traceToolArgSummary } from "../../../common/task-transcript/trace-event-presenter";
import { useToolCallLabels } from "../../../common/task-transcript/use-tool-call-labels";
import { useTraceIssueLabels } from "../../../common/task-transcript/use-trace-issue-labels";
import { useT } from "../../../i18n";
import { DeliverableThumbnail } from "../deliverables/deliverable-thumbnail";
import { useTriggerText } from "../task-run-labels";
import { latestPicture, runningTask } from "./facts";

/** How many of a run's last actions are shown. */
const LINES = 4;

/** One line per action or thing said, latest last. */
function useLastActions(task: AgentTask) {
  const { data } = useTaskMessages(task, task.status === "running");
  const items = useMemo(() => buildTimeline(data ?? []), [data]);
  const formatText = useTraceIssueLabels(useWorkspaceId(), task.issue_id, items, true);
  const labels = useToolCallLabels();
  const line = (item: TimelineItem): string => {
    if (item.type === "text") return traceEventSummary({ type: "text", content: formatText(item.content ?? "") });
    const call = resolveToolCallEvent(item.tool, item, !!item.detailsHidden);
    const summary = toolCallEventSummary(call, item, !!item.detailsHidden, (input) => traceToolArgSummary(input, { formatText }), labels);
    return call ? toolCallText(call, summary, labels) : [item.tool, summary].filter(Boolean).join(" ");
  };
  return items
    .filter((item) => item.type === "tool_use" || item.type === "text")
    .slice(-LINES)
    .map((item) => ({ seq: item.seq, text: redactSecrets(line(item)) }))
    .filter((entry) => entry.text);
}

function Now({ task, picture, onTalk }: { task: AgentTask; picture: Attachment | null; onTalk?: () => void }) {
  const { t } = useT("tasks");
  const { getAgentName } = useActorName();
  const what = useTriggerText(task);
  const actions = useLastActions(task);
  const running = task.status === "running";
  return (
    <section
      aria-label={t(($) => $.task.now)}
      data-slot="task-now"
      data-find-ignore
      className={cn("relative mt-4 grid gap-4 overflow-hidden rounded-xl border border-surface-border bg-card p-4", picture && "@lg:grid-cols-[14rem_minmax(0,1fr)]")}
    >
      {running && (
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden">
          <span className="block h-full w-full animate-nav-progress-sweep bg-linear-to-r from-transparent via-success to-transparent [animation-duration:3.4s] motion-reduce:animate-none" />
        </span>
      )}
      {picture && <DeliverableThumbnail attachment={picture} showTypeLabel={false} className="h-36 w-full rounded-lg object-cover" />}
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ActorAvatar actorType="agent" actorId={task.agent_id} size="md" showStatusDot enableHoverCard profileLink={false} />
          <p className="min-w-0 flex-1 truncate text-body">
            <span className="font-medium">{getAgentName(task.agent_id)}</span> <span className="text-muted-foreground">{what}</span>
          </p>
          {onTalk && (
            <Button variant="ghost" size="sm" onClick={onTalk}>
              {t(($) => $.task.talk)}
            </Button>
          )}
        </div>
        {actions.length > 0 ? (
          <ol className="flex flex-col gap-1 pl-8 text-label text-muted-foreground">
            {actions.map((action, i) => (
              <li key={action.seq} className={cn("truncate", i === actions.length - 1 && "text-foreground")}>
                {action.text}
              </li>
            ))}
          </ol>
        ) : (
          !running && <p className="pl-8 text-label text-muted-foreground">{t(($) => $.task.queued)}</p>
        )}
      </div>
    </section>
  );
}

/** Who works on the card right now, on what, and the last thing they did. */
export function TaskNow({
  tasks,
  attachments,
  onTalk,
}: {
  tasks: readonly AgentTask[] | undefined;
  attachments: readonly Attachment[] | undefined;
  onTalk?: () => void;
}) {
  const task = runningTask(tasks) ?? tasks?.find((t) => t.status === "queued" || t.status === "dispatched") ?? null;
  if (!task) return null;
  return <Now key={task.id} task={task} picture={latestPicture(attachments)} onTalk={onTalk} />;
}
