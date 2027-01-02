"use client";

/**
 * The step waits for the person: the same ways out as the task page and the
 * plan, through the same mutations. It is drawn from the task's own state, so
 * a decision taken elsewhere removes it.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { useSendBackStore } from "@multica/core/panel";
import { approvalTarget, startedByMove, stepAsk, stepExits } from "@multica/core/projects/plan";
import { projectDetailOptions } from "@multica/core/projects/queries";
import type { Issue, IssueStatus, IssueWorkflow } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowRight, Check, Undo2 } from "@multica/ui/icons";
import { PassOnButton } from "../dossier/pass-on";
import { ReadonlyContent } from "../editor";
import { laneOf } from "../issues/components/task-flow";
import { useStatusLabel } from "../issues/utils/status-label";
import { ApproveDialog } from "../projects/components/plan/approve-dialog";
import { useT } from "../i18n";

/** Where the task can go from its step, and who that would start. */
function useExits(issue: Issue, workflow: IssueWorkflow | null, been: readonly string[]) {
  const wsId = useWorkspaceId();
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const { getActorName } = useActorName();
  const { data: project } = useQuery({ ...projectDetailOptions(wsId, issue.project_id ?? ""), enabled: !!issue.project_id });
  const isAside = (status: string) => categoryOf(status) === "closed";
  const { next, back: declared } = stepExits(workflow, issue.status, isAside);
  // A step that declares no way back still returns to the last step before it the task went through.
  const lane = laneOf(workflow as Parameters<typeof laneOf>[0], issue)?.key;
  const path = (workflow?.steps ?? []).filter((step) => {
    const lanes = (step as { lane_keys?: string[] }).lane_keys;
    return !lane || !lanes?.length || lanes.includes(lane) || step.status_key === issue.status;
  });
  const earlier = new Set(path.slice(0, Math.max(0, path.findIndex((step) => step.status_key === issue.status))).map((step) => step.status_key));
  const back = declared ?? been.findLast((status) => earlier.has(status)) ?? null;
  const starterOf = (status: string) => {
    const who = startedByMove({
      workflow,
      issue,
      status,
      lead: project ? { type: project.lead_type, id: project.lead_id } : null,
      isParked,
      closes: (key) => ["done", "closed"].includes(categoryOf(key)),
    });
    return who ? getActorName(who.type, who.id) : null;
  };
  const target = next && stepAsk(workflow, issue.status, isAside) === "approve" ? approvalTarget(workflow, issue.status, isAside) : null;
  return { next, back, starterOf, target };
}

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
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const { getActorName } = useActorName();
  const { next, back, starterOf, target } = useExits(issue, workflow, been);
  const update = useUpdateIssue();
  const askSendBack = useSendBackStore((s) => s.ask);
  const [approving, setApproving] = useState(false);
  const text = issue.description ?? "";
  // Nothing is approved unread, and nothing without a text.
  const approvable = !!target && !!text.trim() && !!workflowStep(workflow, target.status);
  if (!next && !back) return null;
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
        {next ? t(($) => $.decision.question, { step: stepName(next) }) : t(($) => $.decision.question_back)}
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
            {t(($) => $.decision.back, { step: stepName(back) })}
          </Button>
        )}
        {approvable ? (
          <Button size="sm" onClick={() => setApproving(true)}>
            <Check />
            {t(($) => $.decision.approve)}
          </Button>
        ) : next ? (
          <Button size="sm" className="h-auto min-h-7 max-w-full py-1 whitespace-normal" disabled={update.isPending} onClick={() => move(next)}>
            <ArrowRight />
            {starts
              ? t(($) => $.decision.starts, { step: stepName(next), agent: starts })
              : t(($) => $.decision.move, { step: stepName(next) })}
          </Button>
        ) : null}
        <PassOnButton issueId={issue.id} variant="outline" />
      </div>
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
