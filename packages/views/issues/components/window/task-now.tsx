"use client";

import { useMemo, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useTaskMessages } from "@multica/core/chat/queries";
import type { AgentTask, Attachment } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { ActorAvatar } from "../../../common/actor-avatar";
import { TranscriptButton } from "../../../common/task-transcript";
import { buildTimeline, type TimelineItem } from "../../../common/task-transcript/build-timeline";
import { redactSecrets } from "../../../common/task-transcript/redact";
import { resolveToolCallEvent, toolCallEventSummary, toolCallText } from "../../../common/task-transcript/tool-call-semantics";
import { traceEventSummary, traceToolArgSummary } from "../../../common/task-transcript/trace-event-presenter";
import { useToolCallLabels } from "../../../common/task-transcript/use-tool-call-labels";
import { useTraceIssueLabels } from "../../../common/task-transcript/use-trace-issue-labels";
import { useT } from "../../../i18n";
import { DeliverableThumbnail } from "../deliverables/deliverable-thumbnail";
import { RunActions } from "../run-actions";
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

function Now({ task, picture, readOnly }: { task: AgentTask; picture: Attachment | null; readOnly?: boolean }) {
  const { t } = useT("tasks");
  const { getAgentName } = useActorName();
  const what = useTriggerText(task);
  const [reading, setReading] = useState(false);
  const actions = useLastActions(task);
  const running = task.status === "running";
  const last = actions.at(-1)?.text ?? (running ? what : t(($) => $.task.queued));
  return (
    <section
      aria-label={t(($) => $.task.now)}
      data-slot="task-now"
      data-find-ignore
      className="relative mt-3 flex min-w-0 flex-wrap items-center gap-2 overflow-hidden rounded-xl border border-surface-border bg-card px-3 py-2"
    >
      {running && (
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden">
          <span className="block h-full w-full animate-nav-progress-sweep bg-linear-to-r from-transparent via-success to-transparent [animation-duration:3.4s] motion-reduce:animate-none" />
        </span>
      )}
      <ActorAvatar actorType="agent" actorId={task.agent_id} size="md" showStatusDot enableHoverCard profileLink={false} />
      {/* The line is the way into the whole run, read live. */}
      <button
        type="button"
        onClick={() => setReading(true)}
        disabled={!running}
        className="flex min-w-48 flex-1 items-baseline gap-2 rounded-sm text-left text-label outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="shrink-0 font-medium">{getAgentName(task.agent_id)}</span>
        <span className="min-w-0 truncate text-muted-foreground" title={last}>
          {last}
        </span>
      </button>
      {picture && <DeliverableThumbnail attachment={picture} showTypeLabel={false} className="h-8 w-12 shrink-0 rounded-md object-cover" />}
      {!readOnly && <RunActions task={task} />}
      {reading && (
        <TranscriptButton
          task={task}
          agentName={getAgentName(task.agent_id)}
          isLive={running}
          renderButton={false}
          open
          onOpenChange={(open) => {
            if (!open) setReading(false);
          }}
        />
      )}
    </section>
  );
}

/** Who works on the card right now, on what, and the last thing they did. */
export function TaskNow({
  tasks,
  attachments,
  readOnly,
}: {
  tasks: readonly AgentTask[] | undefined;
  attachments: readonly Attachment[] | undefined;
  readOnly?: boolean;
}) {
  const task = runningTask(tasks) ?? tasks?.find((t) => t.status === "queued" || t.status === "dispatched") ?? null;
  if (!task) return null;
  return <Now key={task.id} task={task} picture={latestPicture(attachments)} readOnly={readOnly} />;
}
