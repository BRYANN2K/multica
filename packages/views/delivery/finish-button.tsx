"use client";

/** Ends the task in its own studio, offered where it would be passed on: no other studio takes it. */

import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Issue, IssueStatus } from "@multica/core/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../i18n";
import { useTaskWorkflow } from "../issues/components/task-flow";
import { useStatusLabel } from "../issues/utils/status-label";
import { useStepExits } from "../task-chat/step-exits";
import { useGuardedMove } from "../window/task-view/use-guarded-move";

type ButtonLook = Pick<React.ComponentProps<typeof Button>, "size" | "className" | "disabled">;

export function FinishButton({ issue, onDone, disabled, ...look }: { issue: Issue; onDone?: () => void } & ButtonLook) {
  const { t } = useT("delivery");
  const { t: tFactory } = useT("factory");
  const stepName = useStatusLabel(useWorkspaceId());
  const { next, ends, merge, pending } = useStepExits(issue, useTaskWorkflow(issue), []);
  const { move } = useGuardedMove(issue);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  // Nothing finishes a task while its code is not in.
  if (pending || merge || !ends || !next) return null;

  const step = stepName(next as IssueStatus);
  const finish = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const result = await move(issue.status, next);
      if (result.moved) toast.success(tFactory(($) => $.view.canvas.moved, { step }));
      else toast.warning(tFactory(($) => $.view.canvas.moved_elsewhere, { step: stepName(result.current as IssueStatus) }));
      onDone?.();
    } catch {
      toast.error(tFactory(($) => $.view.canvas.move_failed, { step }));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Button type="button" variant="ghost" {...look} title={step} disabled={disabled || busy} aria-busy={busy} onClick={() => void finish()}>
      {t(($) => $.pass.finish)}
    </Button>
  );
}
