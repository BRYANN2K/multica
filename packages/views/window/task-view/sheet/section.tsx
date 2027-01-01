"use client";

/** One section of the sheet's column: a heading, what it counts, and its own loading and failure. */

import type { ReactNode } from "react";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { useT } from "../../../i18n";

export function SheetSection({
  title,
  note,
  actions,
  loading,
  onRetry,
  children,
}: {
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  loading?: boolean;
  /** Set when it could not be read. */
  onRetry?: () => void;
  children?: ReactNode;
}) {
  const { t } = useT("factory");
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-6 items-center gap-2">
        <h3 className="text-label font-semibold">{title}</h3>
        {note != null && <span className="text-caption font-medium text-muted-foreground tabular-nums">{note}</span>}
        {actions && <span className="ml-auto flex items-center gap-1">{actions}</span>}
      </div>
      {loading ? (
        <Skeleton className="h-16 w-full rounded-card" />
      ) : onRetry ? (
        <p role="alert" className="flex items-center gap-2 text-label text-muted-foreground">
          {t(($) => $.view.failed)}
          <Button size="xs" variant="outline" onClick={onRetry}>
            {t(($) => $.view.retry)}
          </Button>
        </p>
      ) : (
        children
      )}
    </section>
  );
}
