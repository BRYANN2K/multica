"use client";

import { useMemo } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useTaskMessages } from "@multica/core/chat/queries";
import type { AgentTask, Attachment } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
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

/** The last action or thing said, as one line. */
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
    .slice(-1)
    .map((item) => ({ seq: item.seq, text: redactSecrets(line(item)) }))
    .filter((entry) => entry.text);
}

function Now({ task, picture, onTalk }: { task: AgentTask; picture: Attachment | null; onTalk?: () => void }) {
  const { t } = useT("tasks");
  const { getAgentName } = useActorName();
  const what = useTriggerText(task);
  const actions = useLastActions(task);
  const running = task.status === "running";
  const last = actions.at(-1)?.text ?? (running ? what : t(($) => $.task.queued));
  return (
    <section
      aria-label={t(($) => $.task.now)}
      data-slot="task-now"
      data-find-ignore
      className="relative mt-3 flex min-w-0 items-center gap-2 overflow-hidden rounded-xl border border-surface-border bg-card px-3 py-2"
    >
      {running && (
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden">
          <span className="block h-full w-full animate-nav-progress-sweep bg-linear-to-r from-transparent via-success to-transparent [animation-duration:3.4s] motion-reduce:animate-none" />
        </span>
      )}
      <ActorAvatar actorType="agent" actorId={task.agent_id} size="md" showStatusDot enableHoverCard profileLink={false} />
      <p className="flex min-w-0 flex-1 items-baseline gap-2 text-label">
        <span className="shrink-0 font-medium">{getAgentName(task.agent_id)}</span>
        {/* The whole run is one press away, in the header. */}
        <span className="min-w-0 truncate text-muted-foreground" title={last}>
          {last}
        </span>
      </p>
      {picture && <DeliverableThumbnail attachment={picture} showTypeLabel={false} className="h-8 w-12 shrink-0 rounded-md object-cover" />}
      {onTalk && (
        <Button variant="ghost" size="sm" onClick={onTalk}>
          {t(($) => $.task.talk)}
        </Button>
      )}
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
