"use client";

import type { ReactNode } from "react";

/**
 * The line over a studio: which of its two faces is shown, the task in hand
 * with its way through the studios, and what its step can do now.
 */
export function StudioTaskHeader({
  switcher,
  title,
  issue,
  onTitle,
  trail,
  actions,
}: {
  switcher: ReactNode;
  /** What is shown when no task is in hand. */
  title?: string;
  issue?: { identifier: string; title: string };
  /** Opens the task sheet. */
  onTitle?: () => void;
  trail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header data-slot="studio-task-header" className="@container/header flex h-11 min-w-0 shrink-0 items-center gap-3 border-b border-border px-3">
      {switcher}
      {issue && (
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-mono text-caption text-muted-foreground">{issue.identifier}</span>
          <h1 className="min-w-0">
            <button
              type="button"
              onClick={onTitle}
              title={issue.title}
              className="block max-w-full truncate rounded-xs text-left text-body font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {issue.title}
            </button>
          </h1>
        </div>
      )}
      {title && <h1 className="min-w-0 truncate text-body text-muted-foreground">{title}</h1>}
      {trail}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
