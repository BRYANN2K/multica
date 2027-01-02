"use client";

/** The frame every view of a task is drawn in, and what it says while it cannot show the view. */

import type { ReactNode } from "react";
import { CircleAlert, History, type IconComponent } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

/** The line over a step looked at after the fact, with the way back. */
export function AfterTheFact({ looked, current, onBack }: { looked: string; current: string; onBack: () => void }) {
  const { t } = useT("factory");
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 border-b bg-muted/60 px-3 py-1.5 text-caption text-muted-foreground">
      <History aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{t(($) => $.view.past, { step: looked })}</span>
      <Button
        size="xs"
        variant="outline"
        className="ml-auto shrink-0"
        onClick={(event) => {
          // This line leaves with the step: the keyboard stays in the view.
          event.currentTarget.closest<HTMLElement>("[data-slot=task-centre]")?.focus();
          onBack();
        }}
      >
        {t(($) => $.view.back, { step: current })}
      </Button>
    </div>
  );
}

/** A view read as a page: a heading, what it is for, then its boxes. */
export function ViewPage({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="@container/view min-h-0 flex-1 overflow-y-auto">
      <div className="flex w-full flex-col gap-3 px-5.5 pt-4.5 pb-10">
        <header>
          <h2 className="text-title font-semibold text-balance">{title}</h2>
          {lead && <p className="mt-0.5 text-label text-muted-foreground">{lead}</p>}
        </header>
        {children}
      </div>
    </div>
  );
}

const TONE = { muted: "text-muted-foreground", success: "text-success", warning: "text-warning" };

export function ViewBox({
  icon: Icon,
  title,
  aside,
  tone = "muted",
  children,
  className,
}: {
  icon: IconComponent;
  title: string;
  aside?: ReactNode;
  tone?: keyof typeof TONE;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn("flex min-w-0 flex-col gap-2 rounded-card border bg-card p-3 shadow-surface", className)}>
      <header className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden className="size-3.5 shrink-0 text-(--box-icon,var(--brand))" />
        <h3 className="min-w-0 truncate text-label font-semibold">{title}</h3>
        {aside != null && <span className={cn("ml-auto shrink-0 text-caption font-medium tabular-nums", TONE[tone])}>{aside}</span>}
      </header>
      {children}
    </section>
  );
}

/** One line of a box: a mark, what it says and, under it, what more is known. */
export function ViewLine({ icon: Icon, tone, note, badge, children }: { icon: IconComponent; tone?: keyof typeof TONE; note?: ReactNode; badge?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2 text-label">
      <Icon aria-hidden className={cn("mt-0.75 size-3.5 shrink-0", TONE[tone ?? "muted"])} />
      <div className="min-w-0 flex-1 break-words">
        {children}
        {note && <div className="text-caption text-muted-foreground">{note}</div>}
      </div>
      {badge && <span className="shrink-0 rounded-md bg-brand/15 px-1.5 text-micro leading-5 font-semibold text-brand">{badge}</span>}
    </div>
  );
}

export function ViewLoading() {
  const { t } = useT("factory");
  return (
    <div role="status" aria-label={t(($) => $.view.loading)} className="flex min-h-0 w-full flex-1 flex-col gap-3 px-5.5 py-4.5">
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-24 w-full rounded-card" />
      <Skeleton className="h-40 w-full rounded-card" />
    </div>
  );
}

/** Nothing to show: says why, and what would fill the view. */
export function ViewEmpty({ icon: Icon, title, hint, action }: { icon: IconComponent; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <Icon aria-hidden className="size-6 text-faint-foreground" />
      <p className="text-body font-medium text-balance">{title}</p>
      {hint && <p className="max-w-96 text-caption text-balance text-muted-foreground">{hint}</p>}
      {action}
    </div>
  );
}

export function ViewFailed({ onRetry, title }: { onRetry: () => void; title?: string }) {
  const { t } = useT("factory");
  return (
    <div role="alert" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <CircleAlert aria-hidden className="size-6 text-destructive" />
      <p className="text-body font-medium text-balance">{title ?? t(($) => $.view.failed)}</p>
      <Button variant="outline" size="xs" onClick={onRetry}>
        {t(($) => $.view.retry)}
      </Button>
    </div>
  );
}
