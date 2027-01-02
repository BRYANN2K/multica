"use client";

import { useId, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { useWorkspaceId } from "@multica/core/hooks";
import { approvalTarget } from "@multica/core/projects/plan";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import type { Issue } from "@multica/core/types";
import { useT } from "../../../i18n";
import { useStepLabels } from "../../../issues/utils/step-label";
import { agentMention, isNoAnswer, NotMoved, SpecChanged, useApproveSpec, useStarterName } from "./plan-actions";
import type { Plan } from "./use-plan";

/** Where an approval sends a task, and who takes it there. */
export interface Approval {
  agent: { type: "agent" | "squad"; id: string; name: string };
  next: { status: string; name: string };
  /** Who the move starts; null when it starts nobody, on a blocked task for one. */
  starts: string | null;
}

/** Null when no agent's step comes next: there is then nothing an approval would start. */
export function useApproval(plan: Pick<Plan, "workflowOf" | "isAside" | "startedBy">): (issue: Issue) => Approval | null {
  const wsId = useWorkspaceId();
  const stepName = useStepLabels(wsId);
  const { getActorName } = useActorName();
  const starter = useStarterName(plan);
  return (issue) => {
    const target = approvalTarget(plan.workflowOf(issue), issue.status, plan.isAside);
    if (!target) return null;
    const agent = { type: target.type, id: target.id, name: getActorName(target.type, target.id) };
    return { agent, next: { status: target.status, name: stepName(issue, target.status) }, starts: starter(issue, target.status) };
  };
}

/**
 * Shows the exact comment before it is posted. Nothing is sent without the
 * second click, and nothing is approved without a text that was read.
 */
export function ApproveDialog({
  issue,
  approval: { agent, next, starts },
  step,
  seen,
  sendKey,
  onSent,
  onClose,
}: {
  issue: Pick<Issue, "id" | "identifier" | "title">;
  approval: Approval;
  /** The name of the step the task waits at. */
  step: string;
  /** The text the member read. Nothing is sent when it is not the card's any more. */
  seen: string;
  /** Names this approval, when it can be tried again from another opening. */
  sendKey?: string;
  onSent?: () => void;
  onClose: () => void;
}) {
  const { t } = useT("plan");
  const approve = useApproveSpec();
  // One key for this dialog: trying again after a lost answer posts nothing twice.
  // A second tap comes before the button is drawn disabled.
  const sending = useRef(false);
  const own = `plan-approve-${issue.id}-${useId()}-${useState(() => Date.now())[0]}`;
  const key = sendKey ?? own;
  const text = t(($) => $.approve.text, { step, next: next.name });
  const changed = approve.error instanceof SpecChanged;
  if (!seen.trim()) return null;

  return (
    <AlertDialog open onOpenChange={(open) => !open && !approve.isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(($) => $.approve.title, { step })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(($) => $.approve.lead, { card: `${issue.identifier} ${issue.title}`, next: next.name })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <blockquote data-testid="plan-approve-text" className="rounded-lg border bg-muted/40 px-3 py-2 text-body">
          <span className="font-medium text-brand">@{agent.name}</span> {text}
        </blockquote>
        {approve.isError && (
          <p role="alert" className="text-caption text-destructive">
            {changed
              ? t(($) => $.phone.changed)
              : approve.error instanceof NotMoved
                ? t(($) => $.approve.not_moved, { next: next.name, reason: approve.error.message })
              : isNoAnswer(approve.error)
                ? t(($) => $.phone.no_reply)
                : `${t(($) => $.approve.failed)} ${approve.error.message}`}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={approve.isPending}>{t(($) => $.approve.cancel)}</AlertDialogCancel>
          <Button
            disabled={approve.isPending || changed}
            onClick={() => {
              if (sending.current) return;
              sending.current = true;
              approve.mutate(
                { issueId: issue.id, content: `${agentMention(agent)} ${text}`, key, seen, move: next.status },
                {
                  onSuccess: () => {
                    onSent?.();
                    onClose();
                  },
                  onSettled: () => (sending.current = false),
                },
              );
            }}
          >
            {starts ? t(($) => $.approve.send_starts, { agent: starts }) : t(($) => $.approve.send)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
