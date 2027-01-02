"use client";

import { useQuery } from "@tanstack/react-query";
import { issueVerdictsOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { cardCriteria } from "@multica/core/issues/proofs";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { AgentTask, Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { cn } from "@multica/ui/lib/utils";
import { useT, useTimeAgo } from "../../../i18n";
import { IssueAgentActivityIndicator } from "../issue-agent-activity-indicator";
import { withServerVerdicts } from "../criteria/server-verdicts";
import { useTriggerText } from "../task-run-labels";
import { useWindowBoard } from "./board-context";
import { WindowCardAction } from "./card";
import { criteriaSegments, runningTask } from "./facts";
import { inSight } from "./in-sight";
import { useOnScreen } from "./use-on-screen";

const ACTIVE = new Set<AgentTask["status"]>(["queued", "dispatched", "running"]);

/** The newest run of a card, when that one failed. */
function lastFailed(tasks: readonly AgentTask[]): boolean {
  let last: AgentTask | null = null;
  for (const task of tasks) if (!last || task.created_at > last.created_at) last = task;
  return last?.status === "failed";
}

function Trigger({ task }: { task: AgentTask }) {
  return <span className="min-w-0 truncate text-foreground">{useTriggerText(task)}</span>;
}

/**
 * The bottom of a card: what it waits for or what happens to it, how many
 * criteria hold, and the one thing the person has to do.
 */
export function WindowCardState({ issue }: { issue: Issue }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const board = useWindowBoard();
  const { ref, onScreen } = useOnScreen();
  const { data: detail } = useQuery({ ...issueDetailOptions(wsId, issue.id), ...inSight(onScreen) });
  const { data: timeline } = useQuery({ ...issueTimelineOptions(issue.id), ...inSight(onScreen) });
  const { data: server } = useQuery({ ...issueVerdictsOptions(wsId, issue.id), ...inSight(onScreen) });
  const settings = usePlanStore((s) => s.settings);
  const { getActorName } = useActorName();
  const timeAgo = useTimeAgo();
  if (!board) return null;

  const criteria = criteriaSegments(
    timeline
      ? withServerVerdicts(cardCriteria(detail?.description ?? issue.description ?? "", timeline, settings.verdictTable, settings.proofTable), server?.verdicts ?? [])
      : null,
  );
  const facts = board.factsById.get(issue.id);
  const tasks = board.plan.tasksByIssue.get(issue.id) ?? [];
  const task = runningTask(tasks);
  const busy = tasks.some((run) => ACTIVE.has(run.status));
  const closed = issue.status_category === "done" || issue.status_category === "closed";
  const pulls = facts?.pull_requests;

  const questionId = board.plan.questionByIssue.get(issue.id);
  const question =
    facts?.question?.title ||
    (questionId === undefined
      ? null
      : (timeline?.find((e) => e.id === questionId)?.question?.questions[0]?.title ?? t(($) => $.board.question)));

  // What needs someone, worst first. One line: the card opens for the rest.
  const alert: { text: string; tone: string } | null = facts?.hold
    ? { text: t(($) => $.board.held, { count: facts.hold!.returns }), tone: "text-warning" }
    : question
      ? { text: question, tone: "text-warning" }
      : criteria?.failed
        ? { text: criteria.failed.text ?? criteria.failed.id, tone: "text-destructive" }
        : !closed && !busy && lastFailed(tasks)
          ? { text: t(($) => $.board.run_failed), tone: "text-destructive" }
          : pulls?.open && pulls.checks_failed
            ? { text: t(($) => $.board.checks_red, { count: pulls.checks_failed }), tone: "text-destructive" }
            : null;

  const delivery =
    pulls?.open && pulls.checks_running
      ? t(($) => $.board.checks_pending)
      : pulls?.open && pulls.checks_total && pulls.checks_passed === pulls.checks_total
        ? t(($) => $.board.checks_passed, { count: pulls.checks_passed })
        : pulls?.merged && !pulls.open
          ? pulls.merged_at
            ? t(($) => $.board.merged_ago, { time: timeAgo(pulls.merged_at!) })
            : t(($) => $.board.merged)
          : null;

  const whose =
    closed || busy
      ? null
      : issue.assignee_type && issue.assignee_id
        ? t(($) => $.board.for_actor, { name: getActorName(issue.assignee_type!, issue.assignee_id!) })
        : t(($) => $.board.nobody);

  const resting = alert ? null : task ? null : (delivery ?? whose);

  return (
    <div className="mt-2 flex min-w-0 flex-wrap items-end gap-x-2 gap-y-2 text-caption text-muted-foreground empty:hidden">
      {/* Its parent is the card: that is what has to be in sight. */}
      <span ref={ref} aria-hidden className="absolute top-0 h-px w-px" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {alert && <p className={cn("line-clamp-2", alert.tone)}>{alert.text}</p>}
        <div className="flex min-w-0 items-center gap-2 empty:hidden">
          <IssueAgentActivityIndicator
            className="relative z-10"
            issueId={issue.id}
            dedupeActorId={issue.assignee_id}
          />
          {!alert && task && <Trigger task={task} />}
          {resting && <span className="min-w-0 truncate">{resting}</span>}
        </div>
      </div>
      {criteria && (
        <span
          role="img"
          aria-label={t(($) => $.board.criteria, { held: criteria.held, total: criteria.segments.length })}
          className="shrink-0 font-mono tabular-nums"
        >
          {criteria.held}/{criteria.segments.length}
        </span>
      )}
      <WindowCardAction issue={issue} />
    </div>
  );
}
