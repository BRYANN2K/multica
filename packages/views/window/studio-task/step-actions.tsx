"use client";

/**
 * What the header offers for the task's step: the same ways out as the chat's
 * decision card while it waits for the person, the stop of the run while an
 * agent works, and the warning of a finished task whose code is not merged.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuthStore } from "@multica/core/auth";
import { isDossier } from "@multica/core/dossier";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { useCancelIssueRun, useUpdateIssue } from "@multica/core/issues/mutations";
import { issueTasksOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { useSendBackStore } from "@multica/core/panel";
import { useIsGuest } from "@multica/core/permissions";
import type { Issue, IssueStatus } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { agentListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowRight, Check, Send, Square, TriangleAlert, Undo2 } from "@multica/ui/icons";
import { AskBackButton, PassTaskButton } from "../../delivery/pass-buttons";
import { usePassing } from "../../delivery/use-passing";
import { MakeFindingTasksButton, useFindingsLeft } from "../../dossier/findings";
import { useTaskHold, useTaskWorkflow } from "../../issues/components/task-flow";
import { useStatusLabel } from "../../issues/utils/status-label";
import { workflowHistory } from "../../issues/utils/workflow-history";
import { ApproveDialog } from "../../projects/components/plan/approve-dialog";
import { TaskMerge } from "../../review-queue/task-merge";
import { chatStanding } from "../../task-chat/standing";
import { useExitWords, useStepExits, useUnmergedPulls } from "../../task-chat/step-exits";
import { useT } from "../../i18n";
import { CanvasTaskActions } from "../task-view/canvas-actions";

const ACTIVE = new Set(["running", "dispatched", "queued", "waiting_local_directory"]);

export function StepActions({
  issue,
  canvas = false,
}: {
  issue: Issue;
  /** The step shows the live design canvas: its notes and its approval take the place of the plain buttons. */
  canvas?: boolean;
}) {
  const { t } = useT("window");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id) ?? null;
  const guest = useIsGuest(wsId);
  const { categoryOf } = useIssueStatuses(wsId);
  const { data: timeline = [] } = useQuery(issueTimelineOptions(issue.id));
  const { data: tasks = [] } = useQuery({ ...issueTasksOptions(issue.id), enabled: !guest });
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));
  const workflow = useTaskWorkflow(issue);
  const held = !!useTaskHold(wsId, issue.id);
  const cancel = useCancelIssueRun(issue.id);
  // An audit's first decision: until its findings are tasks, the other ways out stand back.
  const audited = useFindingsLeft(issue) > 0;
  const finished = ["done", "closed"].includes(categoryOf(issue.status));
  const idle = finished || issue.status === "backlog";

  const standing = useMemo(
    () =>
      chatStanding({
        issue,
        step: workflowStep(workflow, issue.status) ?? null,
        idle,
        timeline,
        tasks,
        agents,
        squads,
        userId,
        guest,
        asking: false,
        held,
      }),
    [issue, workflow, idle, timeline, tasks, agents, squads, userId, guest, held],
  );
  // Nobody holds it, as on a first step without an agent: whoever reads it sends it on.
  const open = !idle && !standing.holder && standing.state === "resting";
  const running = tasks.find((task) => ACTIVE.has(task.status));
  const { pulls } = useUnmergedPulls(issue.id, !guest);
  const left = finished && categoryOf(issue.status) === "done" ? pulls[0] : undefined;

  if (guest) return null;
  return (
    <>
      <AskBackButton issue={issue} variant="ghost" />
      {running && (
        <Button
          variant="outline"
          size="sm"
          disabled={cancel.isPending}
          onClick={() => void cancel.mutateAsync(running.id).catch(() => toast.error(t(($) => $.task.stop_failed)))}
        >
          <Square />
          {t(($) => $.task.stop)}
        </Button>
      )}
      {left ? (
        <>
          <p role="status" className="flex items-center gap-1.5 text-caption text-warning">
            <TriangleAlert aria-hidden className="size-3.5" />
            {t(($) => $.task.pr_not_merged, { number: left.number })}
          </p>
          <TaskMerge issue={issue} pull={left} compact />
        </>
      ) : (standing.mine || open) && !held ? (
        <Exits issue={issue} workflow={workflow} timeline={timeline} tasks={tasks} canvas={canvas} quiet={audited} />
      ) : canvas && !idle && !held ? (
        // A frame can be read and approved while its agent works on the next one.
        <Exits issue={issue} workflow={workflow} timeline={timeline} tasks={tasks} canvas working />
      ) : !finished && isDossier(issue.description) ? (
        // What a dossier holds can be decided on at any time, also while its agent works.
        <PassTaskButton issue={issue} variant={audited ? "outline" : "default"} />
      ) : null}
      {audited && <MakeFindingTasksButton issue={issue} />}
    </>
  );
}

function Exits({
  issue,
  workflow,
  timeline,
  tasks,
  canvas,
  working = false,
  quiet = false,
}: {
  issue: Issue;
  canvas: boolean;
  /** The step is not the person's yet: it is not sent back from here. */
  working?: boolean;
  /** Another decision comes first. */
  quiet?: boolean;
  workflow: ReturnType<typeof useTaskWorkflow>;
  timeline: Parameters<typeof workflowHistory>[0]["timeline"];
  tasks: Parameters<typeof workflowHistory>[0]["tasks"];
}) {
  const { t } = useT("taskchat");
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const { getActorName } = useActorName();
  const been = useMemo(
    () => workflowHistory({ issue, timeline, tasks }, Date.now()).visits.flatMap((visit) => visit.status ?? []),
    [issue, timeline, tasks],
  );
  const exits = useStepExits(issue, workflow, been);
  const { next, back, starterOf, target, merge, pending, ends } = exits;
  const words = useExitWords(issue, exits);
  const { goesOn, pending: reading } = usePassing(issue);
  const update = useUpdateIssue();
  const askSendBack = useSendBackStore((s) => s.ask);
  const [approving, setApproving] = useState(false);
  const text = issue.description ?? "";
  const approvable = !merge && !!target && !!text.trim() && !!workflowStep(workflow, target.status);
  const passes = ends && !merge && goesOn;
  // Nor until it is known whether a studio follows: the main button would change under the pointer.
  if (pending || (ends && reading)) return null;
  // Not a per-call callback: the header changes as soon as the task moves, and the failure must still be said.
  const move = (status: string) =>
    void update.mutateAsync({ id: issue.id, status: status as IssueStatus }).catch(() => toast.error(t(($) => $.decision.failed)));

  return (
    <>
      {/* On the canvas the chat's card alone sends it back: the line has the canvas's own actions. */}
      {back && !working && !canvas && (
        <Button variant="ghost" size="sm" onClick={() => askSendBack(issue.id, back as IssueStatus)}>
          <Undo2 />
          {words.back}
        </Button>
      )}
      {merge ? (
        <TaskMerge issue={issue} pull={merge} label={words.merge} compact />
      ) : canvas ? (
        <CanvasTaskActions issue={issue} quiet={quiet} />
      ) : approvable ? (
        <Button size="sm" onClick={() => setApproving(true)}>
          <Check />
          {t(($) => $.decision.approve)}
        </Button>
      ) : next && !passes ? (
        // At the end of its studio a task is passed on; finishing it there is a choice of that dialog.
        <Button size="sm" variant={quiet ? "outline" : "default"} title={words.onHint} disabled={update.isPending} onClick={() => move(next)}>
          {words.onHint ? <Check /> : ends ? <Send /> : <ArrowRight />}
          {words.on}
        </Button>
      ) : null}
      {/* On the canvas its own actions pass the task on: which is the main one depends on the frame. */}
      {(passes ? !canvas : isDossier(text)) && <PassTaskButton issue={issue} variant={passes && !quiet ? "default" : "outline"} />}
      {approving && approvable && (
        <ApproveDialog
          issue={issue}
          approval={{
            agent: { type: target.type, id: target.id, name: getActorName(target.type, target.id) },
            next: { status: target.status, name: stepName(target.status) },
            starts: starterOf(target.status),
          }}
          step={stepName(issue.status)}
          seen={text}
          onClose={() => setApproving(false)}
        />
      )}
    </>
  );
}
