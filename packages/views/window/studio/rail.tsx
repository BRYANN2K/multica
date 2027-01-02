"use client";

// The rail at the right edge of the Studio frame: what the viewer shows.

import type { ReactNode } from "react";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

export interface RailItem {
  id: string;
  label: string;
  icon: ReactNode;
  /** What the viewer shows now. */
  lit?: boolean;
  onSelect: () => void;
  /** A figure over the icon, such as the files changed. */
  count?: number;
  /** A dot over the icon; `notice` says it. */
  dot?: "live" | "changed";
  notice?: string;
  /** A rule is drawn above it. */
  separated?: boolean;
  shortcut?: ReactNode;
}

export function StudioRail({ items, className }: { items: readonly RailItem[]; className?: string }) {
  const { t } = useT("window");
  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t(($) => $.rail.label)}
      data-slot="studio-rail"
      className={cn("flex w-11 shrink-0 flex-col items-center gap-1 border-l border-border py-2", className)}
      onKeyDown={(event) => {
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-rail]")];
        const from = buttons.indexOf(event.target as HTMLButtonElement);
        if (from < 0) return;
        event.preventDefault();
        buttons[(from + step + buttons.length) % buttons.length]!.focus();
      }}
    >
      {items.map((item) => (
        <div key={item.id} className="contents">
          {item.separated && <span aria-hidden className="my-1 h-px w-5 bg-border" />}
          <IconButton
            data-rail={item.id}
            label={item.notice ? `${item.label}, ${item.notice}` : item.label}
            tooltipSide="left"
            shortcut={item.shortcut}
            aria-pressed={item.lit ?? false}
            onClick={item.onSelect}
            className={cn("relative size-8 text-muted-foreground", item.lit && "bg-surface-selected text-foreground")}
          >
            {item.icon}
            {item.count ? (
              <span aria-hidden className="absolute top-0.5 right-0.5 text-micro leading-none tabular-nums text-muted-foreground">
                {item.count > 99 ? "99+" : item.count}
              </span>
            ) : null}
            {item.dot && (
              <span
                aria-hidden
                data-rail-dot={item.dot}
                className={cn("absolute top-1 right-1 size-1.5 rounded-full", item.dot === "live" ? "bg-success" : "bg-brand")}
              />
            )}
          </IconButton>
        </div>
      ))}
    </div>
  );
}
