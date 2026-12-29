"use client";

import { useId, useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { Button } from "@multica/ui/components/ui/button";
import type { Issue } from "@multica/core/types";
import { useT } from "../../../i18n";
import { agentMention, useApproveSpec } from "./plan-actions";

/** Shows the exact comment before it is posted. Nothing is sent without the second click. */
export function ApproveDialog({
  issue,
  agent,
  onClose,
}: {
  issue: Pick<Issue, "id" | "identifier" | "title">;
  agent: { id: string; name: string };
  onClose: () => void;
}) {
  const { t } = useT("plan");
  const approve = useApproveSpec();
  // One key for this dialog: trying again after a lost answer posts nothing twice.
  const key = `plan-approve-${issue.id}-${useId()}-${useState(() => Date.now())[0]}`;
  const text = t(($) => $.approve.text);

  return (
    <AlertDialog open onOpenChange={(open) => !open && !approve.isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(($) => $.approve.title)}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(($) => $.approve.lead, { card: `${issue.identifier} ${issue.title}` })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <blockquote data-testid="plan-approve-text" className="rounded-lg border bg-muted/40 px-3 py-2 text-body">
          <span className="font-medium text-brand">@{agent.name}</span> {text}
        </blockquote>
        {approve.isError && (
          <p role="alert" className="text-caption text-destructive">
            {t(($) => $.approve.failed)} {approve.error instanceof Error ? approve.error.message : null}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={approve.isPending}>{t(($) => $.approve.cancel)}</AlertDialogCancel>
          <Button
            disabled={approve.isPending}
            onClick={() =>
              approve.mutate({ issueId: issue.id, content: `${agentMention(agent)} ${text}`, key }, { onSuccess: onClose })
            }
          >
            {t(($) => $.approve.send)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
