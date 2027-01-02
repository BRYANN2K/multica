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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { ArrowRight, Check, MoreHorizontal, Plus, Rocket, Send, Square, TriangleAlert, Undo2 } from "@multica/ui/icons";
import { dropdownPrimitives } from "../../common/menu-primitives";
import { PassMenuItems, PassTaskButton, usePassOffer } from "../../delivery/pass-buttons";
import { usePassing } from "../../delivery/use-passing";
import { MakeFindingTasksButton, useFindingsLeft } from "../../dossier/findings";
import { useTaskHold, useTaskWorkflow } from "../../issues/components/task-flow";
import { useTaskStepLabel } from "../../issues/utils/step-label";
import { workflowHistory } from "../../issues/utils/workflow-history";
import { ApproveDialog } from "../../projects/components/plan/approve-dialog";
import { TaskMerge } from "../../review-queue/task-merge";
import { chatStanding } from "../../task-chat/standing";
import { useExitWords, useStepExits, useUnmergedPulls } from "../../task-chat/step-exits";
import { useT } from "../../i18n";
import { CanvasTaskActions } from "../task-view/canvas-actions";

const ACTIVE = new Set(["running", "dispatched", "queued", "waiting_local_directory"]);

export function StepActions(props: StepActionsProps) {
  // A guest decides nothing here, and reads nothing of the runs.
  return useIsGuest(useWorkspaceId()) ? null : <Actions {...props} />;
}

interface StepActionsProps {
  issue: Issue;
  /** The step shows the live design canvas: its notes and its approval take the place of the plain buttons. */
  canvas?: boolean;
  /** A passed step is looked at: what the step can do is offered on the step itself. */
  looking?: boolean;
  /** Starts another task of this studio; a button of its own where tasks are born, else in the menu. */
  onNewTask?: () => void;
  birthplace?: boolean;
}

/**
 * One or two buttons: the step's main action, and sending it back or stopping
 * its run. Everything else the task allows is in one menu before them.
 */
function Actions({ issue, canvas = false, looking = false, onNewTask, birthplace = false }: StepActionsProps) {
  const { t } = useT("window");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id) ?? null;
  const { categoryOf } = useIssueStatuses(wsId);
  const { data: timeline = [] } = useQuery(issueTimelineOptions(issue.id));
  const { data: tasks = [] } = useQuery(issueTasksOptions(issue.id));
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));
  const workflow = useTaskWorkflow(issue);
  const held = !!useTaskHold(wsId, issue.id);
  const cancel = useCancelIssueRun(issue.id);
  const offer = usePassOffer(issue);
  const { goesOn, pending: reading } = usePassing(issue);
  // An audit's first decision: until its findings are tasks, the header offers nothing else.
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
        guest: false,
        asking: false,
        held,
      }),
    [issue, workflow, idle, timeline, tasks, agents, squads, userId, held],
  );
  const been = useMemo(
    () => workflowHistory({ issue, timeline, tasks }, Date.now()).visits.flatMap((visit) => visit.status ?? []),
    [issue, timeline, tasks],
  );
  const exits = useStepExits(issue, workflow, been);
  // Nobody holds it, as on a first step without an agent: whoever reads it sends it on.
  const open = !idle && !standing.holder && standing.state === "resting";
  const running = looking ? undefined : tasks.find((task) => ACTIVE.has(task.status));
  const { pulls } = useUnmergedPulls(issue.id);
  const left = finished && categoryOf(issue.status) === "done" ? pulls[0] : undefined;

  const mine = (standing.mine || open) && !held;
  // A frame can be read and approved while its agent works on the next one.
  const deciding = !looking && !left && !audited && (mine || (canvas && !idle && !held));
  // Nor until it is known whether a studio follows: the main button would change under the pointer.
  const known = !exits.pending && !(exits.ends && reading);
  const passes = exits.ends && !exits.merge && goesOn;
  const approvable = !exits.merge && !!exits.target && !!issue.description?.trim() && !!workflowStep(workflow, exits.target.status);
  const moves = !!exits.merge || canvas || approvable || (!!exits.next && !passes);
  // What a dossier holds can be decided on at any time, also while its agent works.
  const passable = !looking && !left && !audited && !finished && offer.offered && (deciding ? known && (passes || offer.dossier) : offer.dossier);
  const passMain = passable && (deciding ? !moves : !running);
  // On the canvas its own actions pass the task on: which is the main one depends on the frame.
  const passMore = passable && !passMain && !(deciding && canvas && passes);
  // Two buttons at most: beside a way back, or the canvas's own actions, the stop makes room.
  const stopMore = !!running && deciding && known && (canvas || !!exits.back);

  const stop = () => running && void cancel.mutateAsync(running.id).catch(() => toast.error(t(($) => $.task.stop_failed)));
  const askBack = !looking && offer.canAskBack;

  return (
    <>
      {onNewTask && birthplace && (
        <Button variant="ghost" size="sm" onClick={onNewTask}>
          <Plus />
          {t(($) => $.task.new_task)}
        </Button>
      )}
      {((onNewTask && !birthplace) || askBack || passMore || stopMore) && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t(($) => $.task.more)} title={t(($) => $.task.more)} />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-52">
            {stopMore && (
              <DropdownMenuItem disabled={cancel.isPending} onClick={stop}>
                <Square className="h-3.5 w-3.5" />
                {t(($) => $.task.stop)}
              </DropdownMenuItem>
            )}
            {(askBack || passMore) && <PassMenuItems issue={issue} primitives={dropdownPrimitives} pass={passMore} />}
            {onNewTask && !birthplace && (
              <DropdownMenuItem onClick={onNewTask}>
                <Plus className="h-3.5 w-3.5" />
                {t(($) => $.task.new_task)}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {running && !stopMore && (
        <Button variant="outline" size="sm" disabled={cancel.isPending} onClick={stop}>
          <Square />
          {t(($) => $.task.stop)}
        </Button>
      )}
      {looking ? null : left ? (
        <>
          {/* Whole, or only read out: a warning cut short says nothing. */}
          <p role="status" className="flex shrink-0 items-center gap-1.5 text-caption whitespace-nowrap text-warning @max-5xl/header:sr-only">
            <TriangleAlert aria-hidden className="size-3.5" />
            {t(($) => $.task.pr_not_merged, { number: left.number })}
          </p>
          <TaskMerge issue={issue} pull={left} compact />
        </>
      ) : audited ? (
        // One decision at a time: the others wait in the chat's own card.
        <MakeFindingTasksButton issue={issue} />
      ) : deciding && known ? (
        <Exits issue={issue} exits={exits} canvas={canvas} approvable={approvable} passes={passes} mine={mine} />
      ) : null}
      {passMain && <PassTaskButton issue={issue} variant={passes ? "default" : "outline"} />}
    </>
  );
}

function Exits({
  issue,
  exits,
  canvas,
  approvable,
  passes,
  mine,
}: {
  issue: Issue;
  exits: ReturnType<typeof useStepExits>;
  canvas: boolean;
  approvable: boolean;
  passes: boolean;
  /** Off, the step is not the person's yet: it is not sent back from here. */
  mine: boolean;
}) {
  const { t } = useT("taskchat");
  const stepName = useTaskStepLabel(issue);
  const { getActorName } = useActorName();
  const { next, back, starterOf, target, merge, ends } = exits;
  const words = useExitWords(issue, exits);
  const update = useUpdateIssue();
  const askSendBack = useSendBackStore((s) => s.ask);
  const [approving, setApproving] = useState(false);
  // Not a per-call callback: the header changes as soon as the task moves, and the failure must still be said.
  const move = (status: string) =>
    void update.mutateAsync({ id: issue.id, status: status as IssueStatus }).catch(() => toast.error(t(($) => $.decision.failed)));

  return (
    <>
      {/* On the canvas the chat's card alone sends it back: the line has the canvas's own actions. */}
      {back && mine && !canvas && (
        <Button variant="ghost" size="sm" onClick={() => askSendBack(issue.id, back as IssueStatus)}>
          <Undo2 />
          {words.back}
        </Button>
      )}
      {merge ? (
        <TaskMerge issue={issue} pull={merge} label={words.merge} icon={words.promotes ? <Rocket /> : undefined} compact />
      ) : canvas ? (
        <CanvasTaskActions issue={issue} />
      ) : approvable ? (
        <Button size="sm" onClick={() => setApproving(true)}>
          <Check />
          {t(($) => $.decision.approve)}
        </Button>
      ) : next && !passes ? (
        // At the end of its studio a task is passed on; finishing it there is a choice of that dialog.
        <Button size="sm" title={words.onHint} disabled={update.isPending} onClick={() => move(next)}>
          {words.onHint ? <Check /> : ends ? <Send /> : <ArrowRight />}
          {words.on}
        </Button>
      ) : null}
      {approving && approvable && target && (
        <ApproveDialog
          issue={issue}
          approval={{
            agent: { type: target.type, id: target.id, name: getActorName(target.type, target.id) },
            next: { status: target.status, name: stepName(target.status) },
            starts: starterOf(target.status),
          }}
          step={stepName(issue.status)}
          seen={issue.description ?? ""}
          onClose={() => setApproving(false)}
        />
      )}
    </>
  );
}
