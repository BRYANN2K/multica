"use client";

/**
 * The step waits for the person: the same ways out as the task page and the
 * plan, through the same mutations. It is drawn from the task's own state, so
 * a decision taken elsewhere removes it.
 */
import { useState } from "react";
import { toast } from "sonner";
import { isDossier } from "@multica/core/dossier";
import { workflowStep } from "@multica/core/issue-workflows";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { useSendBackStore } from "@multica/core/panel";
import type { Issue, IssueStatus, IssueWorkflow } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowRight, Check, Rocket, Send, Stamp, Undo2 } from "@multica/ui/icons";
import { PassTaskButton } from "../delivery/pass-buttons";
import { usePassing } from "../delivery/use-passing";
import { ReadonlyContent } from "../editor";
import { useTaskStepLabel } from "../issues/utils/step-label";
import { ApproveDialog } from "../projects/components/plan/approve-dialog";
import { useT } from "../i18n";
import { TaskMerge } from "../review-queue/task-merge";
import { useCanvasApproval } from "../window/task-view/canvas-actions";
import { useExitWords, useStepExits, useUnmergedPulls } from "./step-exits";

export function DecisionCard({
  issue,
  workflow,
  been,
}: {
  issue: Issue;
  workflow: IssueWorkflow | null;
  /** The statuses the task went through, oldest first. */
  been: readonly string[];
}) {
  const { t } = useT("taskchat");
  const { t: tDelivery } = useT("delivery");
  const { t: tFactory } = useT("factory");
  const stepName = useTaskStepLabel(issue);
  const { getActorName } = useActorName();
  const exits = useStepExits(issue, workflow, been);
  const { next, back, starterOf, target, merge, pending, ends, view } = exits;
  const words = useExitWords(issue, exits);
  const { goesOn, next: studio, pending: reading } = usePassing(issue);
  const canvas = useCanvasApproval(issue);
  const update = useUpdateIssue();
  const askSendBack = useSendBackStore((s) => s.ask);
  const [approving, setApproving] = useState(false);
  const text = issue.description ?? "";
  // Nothing is approved unread, and nothing without a text.
  // On the canvas it is the frame that is approved, by the canvas's own action.
  const onCanvas = view === "canvas" && !merge;
  const passes = ends && goesOn && !merge;
  const approvable = !onCanvas && !merge && !!target && !!text.trim() && !!workflowStep(workflow, target.status);
  // Nothing is offered until the pull requests are known: "move on" could finish a task whose code is not in.
  if (pending || (ends && reading) || (!next && !back && !merge)) return null;
  // Not a per-call callback: the card leaves as soon as the task moves, and the failure must still be said.
  const move = (status: string) =>
    void update.mutateAsync({ id: issue.id, status: status as IssueStatus }).catch(() => toast.error(t(($) => $.decision.failed)));
  const starts = next ? starterOf(next) : null;

  return (
    <section
      aria-label={t(($) => $.decision.label)}
      data-slot="task-chat-decision"
      className="flex min-w-0 flex-col gap-2 rounded-card border border-warning/50 bg-warning/5 p-3"
    >
      <p className="text-label text-foreground">
        {passes && studio ? tDelivery(($) => $.pass.question, { studio: studio.name }) : words.question}
      </p>
      {approvable && (
        <div tabIndex={0} className="max-h-40 overflow-y-auto rounded-md border bg-muted/40 px-3 py-2 text-caption">
          <ReadonlyContent content={text} />
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {back && (
          <Button size="sm" variant="ghost" onClick={() => askSendBack(issue.id, back as IssueStatus)}>
            <Undo2 />
            {words.back}
          </Button>
        )}
        {merge ? (
          <TaskMerge issue={issue} pull={merge} label={words.merge} icon={words.promotes ? <Rocket /> : undefined} />
        ) : approvable ? (
          <Button size="sm" onClick={() => setApproving(true)}>
            <Check />
            {t(($) => $.decision.approve)}
          </Button>
        ) : onCanvas && canvas.toApprove ? (
          <Button size="sm" onClick={canvas.ask}>
            <Stamp />
            {tFactory(($) => $.view.canvas.approve)}
          </Button>
        ) : next && !passes ? (
          <Button
            size="sm"
            // Without a frame to approve the task can still move on, which approves nothing.
            variant={onCanvas ? "outline" : "default"}
            className="h-auto min-h-7 max-w-full py-1 whitespace-normal"
            title={words.onHint}
            disabled={update.isPending}
            onClick={() => move(next)}
          >
            {words.onHint ? <Check /> : ends ? <Send /> : <ArrowRight />}
            {starts && !words.onHint ? t(($) => $.decision.starts, { step: stepName(next), agent: starts }) : words.on}
          </Button>
        ) : null}
        {/* Before the last step, passing it on early is in the header's menu. */}
        {(passes || (ends && isDossier(text))) && <PassTaskButton issue={issue} variant={passes && !(onCanvas && canvas.toApprove) ? "default" : "outline"} />}
      </div>
      {canvas.dialog}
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
    </section>
  );
}

/** A task set as done whose code is not in: said in the thread, with the merge. */
export function UnmergedCard({ issue }: { issue: Issue }) {
  const { t } = useT("window");
  const { pulls } = useUnmergedPulls(issue.id);
  const pull = pulls[0];
  if (!pull) return null;
  return (
    <section
      aria-label={t(($) => $.task.pr_not_merged, { number: pull.number })}
      data-slot="task-chat-unmerged"
      className="flex min-w-0 flex-col gap-2 rounded-card border border-warning/50 bg-warning/5 p-3"
    >
      <p className="text-label text-foreground">{t(($) => $.task.pr_not_merged, { number: pull.number })}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <TaskMerge issue={issue} pull={pull} />
      </div>
    </section>
  );
}
