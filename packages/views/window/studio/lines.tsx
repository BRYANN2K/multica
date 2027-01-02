"use client";

// The pages of the space in the Studio frame: a column of cards, each a list of
// lines. A line leads somewhere, or holds one control.

import type { ReactNode } from "react";
import { ChevronRight } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { AppLink } from "../../navigation";

const LINE = "flex min-h-13 w-full min-w-0 scroll-mt-6 items-center gap-3 px-3.5 py-2.5 text-left text-body first:rounded-t-xl last:rounded-b-xl";
const WAY =
  "cursor-pointer hover:bg-surface-hover outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring data-[flash=true]:bg-surface-selected";

export function StudioSection({ title, anchor, children }: { title?: string; anchor?: string; children: ReactNode }) {
  return (
    <section aria-label={title} data-settings-anchor={anchor} className="min-w-0 scroll-mt-6">
      {title && <h3 className="mb-2 text-label font-semibold text-foreground">{title}</h3>}
      <div className="divide-y divide-border rounded-xl border border-border bg-surface/85">{children}</div>
    </section>
  );
}

export function StudioLine({
  icon,
  label,
  hint,
  value,
  href,
  anchor,
  children,
}: {
  icon?: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  /** Said at the end of the line, before its chevron. */
  value?: ReactNode;
  href?: string;
  anchor?: string;
  /** The control of a line that leads nowhere. */
  children?: ReactNode;
}) {
  const inside = (
    <>
      {icon && <span className="flex shrink-0 text-muted-foreground [&>svg]:size-4">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-foreground">{label}</span>
        {hint && <span className="block truncate text-caption leading-4 text-muted-foreground">{hint}</span>}
      </span>
      {value && <span className="flex max-w-[50%] min-w-0 shrink-0 items-center gap-1.5 text-muted-foreground">{value}</span>}
      {href && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      {children}
    </>
  );
  const marks = { "data-settings-row": "", "data-settings-anchor": anchor };
  return href ? (
    <AppLink href={href} className={cn(LINE, WAY)} {...marks}>
      {inside}
    </AppLink>
  ) : (
    <div className={LINE} {...marks}>
      {inside}
    </div>
  );
}
