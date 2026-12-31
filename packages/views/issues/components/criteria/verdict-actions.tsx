"use client";

import { Check, XCircle } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { toast } from "sonner";
import { useSaveVerdicts } from "@multica/core/factory/mutations";
import type { VerdictResult } from "@multica/core/types";
import { useT } from "../../../i18n";

/**
 * A person's own verdict on one criterion. Mounted only under a task whose
 * server keeps verdicts. "unknown" takes the verdict back.
 */
export function VerdictActions({
  issueId,
  criterion,
  position,
  current,
}: {
  issueId: string;
  criterion: string;
  position: number;
  current: VerdictResult | null;
}) {
  const { t } = useT("plan");
  const save = useSaveVerdicts();
  const give = (result: VerdictResult) =>
    save
      .mutateAsync({ issueId, verdicts: [{ criterion, position, result }] })
      .catch((error: unknown) =>
        toast.error(t(($) => $.proof.save_failed), { description: error instanceof Error ? error.message : undefined }),
      );
  return (
    <div role="group" aria-label={t(($) => $.proof.your_verdict)} className="flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        variant="outline"
        size="xs"
        aria-pressed={current === "pass"}
        disabled={save.isPending}
        onClick={() => void give(current === "pass" ? "unknown" : "pass")}
      >
        <Check aria-hidden className="text-success" />
        {t(($) => $.settings.held)}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="xs"
        aria-pressed={current === "fail"}
        disabled={save.isPending}
        onClick={() => void give(current === "fail" ? "unknown" : "fail")}
      >
        <XCircle aria-hidden className="text-destructive" />
        {t(($) => $.settings.notHeld)}
      </Button>
    </div>
  );
}
