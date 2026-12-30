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
import { Button } from "@multica/ui/components/ui/button";
import type { Issue } from "@multica/core/types";
import { useT } from "../../../i18n";
import { agentMention, isNoAnswer, SpecChanged, useApproveSpec } from "./plan-actions";

/** Shows the exact comment before it is posted. Nothing is sent without the second click. */
export function ApproveDialog({
  issue,
  agent,
  seen,
  sendKey,
  onSent,
  onClose,
}: {
  issue: Pick<Issue, "id" | "identifier" | "title">;
  agent: { id: string; name: string };
  /** The text the member read. Nothing is sent when it is not the card's any more. */
  seen?: string;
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
  const text = t(($) => $.approve.text);
  const changed = approve.error instanceof SpecChanged;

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
            {changed
              ? t(($) => $.phone.changed)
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
                { issueId: issue.id, content: `${agentMention(agent)} ${text}`, key, seen },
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
            {t(($) => $.approve.send)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
