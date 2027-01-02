"use client";

/**
 * The step's ways out, for the person it waits for, through the same writes as
 * the chat's decision card: the task moves on, or goes back with the words
 * typed. A view says how it calls them: "fine" and "redo" when trying a task.
 */

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { useSendBackStore } from "@multica/core/panel";
import type { Issue, IssueStatus, TimelineEntry } from "@multica/core/types";
import { isImeComposing } from "@multica/core/utils";
import { Check, Stamp, Undo2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { useT } from "../../i18n";
import { useSendBack } from "../../issues/components/window/send-back";
import { useTaskHold, useTaskWorkflow } from "../../issues/components/task-flow";
import { useStatusLabel } from "../../issues/utils/status-label";
import { workflowHistory } from "../../issues/utils/workflow-history";
import { waitsFor } from "../../task-chat/standing";
import { useStepExits } from "../../task-chat/step-exits";
import { ViewBox } from "./shell";

const NO_TIMELINE: TimelineEntry[] = [];

export interface StepDecisionWords {
  title: string;
  /** The button that moves the task on, named after the step it goes to. */
  on: (step: string) => string;
  back: string;
  /** What is said above the buttons. */
  said: (step: string, agent: string | null) => ReactNode;
}

export function PreviewVerdict({ issue }: { issue: Issue }) {
  const { t } = useT("delivery");
  return (
    <StepDecision
      issue={issue}
      words={{
        title: t(($) => $.verdict.title),
        on: () => t(($) => $.verdict.fine),
        back: t(($) => $.verdict.redo),
        said: (step, agent) => (agent ? t(($) => $.verdict.then_starts, { step, agent }) : t(($) => $.verdict.then, { step })),
      }}
    />
  );
}

export function StepDecision({ issue, words }: { issue: Issue; words: StepDecisionWords }) {
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id) ?? null;
  const { categoryOf } = useIssueStatuses(wsId);
  const workflow = useTaskWorkflow(issue);
  const held = !!useTaskHold(wsId, issue.id);
  const closed = ["done", "closed"].includes(categoryOf(issue.status)) || issue.status === "backlog";
  if (held || closed || !waitsFor(issue, workflowStep(workflow, issue.status) ?? null, userId)) return null;
  return <Decision issue={issue} words={words} />;
}

function Decision({ issue, words }: { issue: Issue; words: StepDecisionWords }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const workflow = useTaskWorkflow(issue);
  const { data: timeline = NO_TIMELINE } = useQuery(issueTimelineOptions(issue.id));
  const been = workflowHistory({ issue, timeline, tasks: [] }, Date.now()).visits.flatMap((visit) => visit.status ?? []);
  const { next, back, starterOf, pending } = useStepExits(issue, workflow, been);
  const update = useUpdateIssue();
  // Words not sent yet are shown again; closing the box keeps them.
  const [asked, setAsked] = useState(() => !!useSendBackStore.getState().drafts[issue.id]?.reason);
  if (pending || (!next && !back)) return null;
  const redoing = !!back && asked;
  const starts = next ? starterOf(next) : null;
  const fine = () =>
    next && void update.mutateAsync({ id: issue.id, status: next as IssueStatus }).catch(() => toast.error(t(($) => $.verdict.failed)));

  return (
    <ViewBox icon={Stamp} title={words.title} tone="warning">
      {redoing ? (
        <Redo issue={issue} back={back as IssueStatus} onClose={() => setAsked(false)} />
      ) : (
        <>
          {next && <p className="text-caption text-muted-foreground">{words.said(stepName(next), starts)}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            {next && (
              <Button size="xs" disabled={update.isPending} onClick={fine}>
                <Check />
                {words.on(stepName(next))}
              </Button>
            )}
            {back && (
              <Button size="xs" variant="outline" disabled={update.isPending} onClick={() => setAsked(true)}>
                <Undo2 />
                {words.back}
              </Button>
            )}
          </div>
        </>
      )}
    </ViewBox>
  );
}

function Redo({ issue, back, onClose }: { issue: Issue; back: IssueStatus; onClose: () => void }) {
  const { t } = useT("delivery");
  const { t: tasks } = useT("tasks");
  const stepName = useStatusLabel(useWorkspaceId());
  const send = useSendBack(issue, back, onClose);
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        send.submit();
      }}
    >
      <Textarea
        autoFocus
        rows={3}
        className="text-label"
        aria-label={t(($) => $.verdict.words)}
        placeholder={t(($) => $.verdict.words)}
        value={send.reason}
        onChange={(event) => send.setReason(event.target.value)}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      {send.error && (
        <p role="alert" className="text-caption text-destructive">
          {send.error === "not_moved" ? tasks(($) => $.task.send_back_not_moved) : tasks(($) => $.task.send_back_failed)}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Button type="button" size="xs" variant="ghost" disabled={send.pending} onClick={onClose}>
          {t(($) => $.cancel)}
        </Button>
        <Button type="submit" size="xs" disabled={send.pending}>
          {t(($) => $.verdict.send, { step: stepName(back) })}
        </Button>
      </div>
    </form>
  );
}
