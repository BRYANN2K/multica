"use client";

/** An agent may not loosen a person's step: it leaves a draft, which nobody sees from the map. */

import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../i18n";

export function DraftNotice({ onReview }: { onReview: () => void }) {
  const { t } = useT("factory");
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-surface-border bg-warning/10 px-5 py-1.5 text-caption">
      <span className="min-w-0">{t(($) => $.map.draft_waits)}</span>
      <Button size="xs" variant="outline" onClick={onReview}>
        {t(($) => $.map.draft_review)}
      </Button>
    </div>
  );
}
