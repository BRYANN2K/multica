"use client";

/** What an audit looks at: each area on or off. */

import type { CSSProperties } from "react";
import { paletteColor } from "@multica/core/appearance";
import type { AuditArea } from "@multica/core/types";
import { Circle, CircleCheck } from "@multica/ui/icons";
import { useT } from "../i18n";

export function AreaTiles({
  areas,
  kept,
  onToggle,
  disabled,
}: {
  areas: readonly AuditArea[];
  kept: readonly string[];
  /** Absent: they are only shown. */
  onToggle?: (key: string, on: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useT("dossier");
  return (
    <div role="group" aria-label={t(($) => $.audit.areas)} className="grid gap-3 @md/start:grid-cols-2 @md/view:grid-cols-2 @3xl/start:grid-cols-4 @3xl/view:grid-cols-4">
      {areas.map((area) => {
        const on = kept.includes(area.key);
        const Mark = on ? CircleCheck : Circle;
        return (
          <button
            key={area.key}
            type="button"
            role="checkbox"
            aria-checked={on}
            disabled={disabled || !onToggle}
            onClick={() => onToggle?.(area.key, !on)}
            style={{ "--area": paletteColor(area.color) ?? "var(--brand)" } as CSSProperties}
            className="flex min-w-0 flex-col gap-1.5 rounded-lg border px-4 py-3 text-left not-aria-checked:text-muted-foreground aria-checked:border-(--area)/60 enabled:hover:bg-accent/50"
          >
            <span className="flex min-w-0 items-center gap-2 text-body font-semibold">
              <Mark aria-hidden className={on ? "size-4 shrink-0 text-brand" : "size-4 shrink-0"} />
              <span dir="auto" className="min-w-0 break-words">{area.name}</span>
            </span>
            {area.help && <span dir="auto" className="text-label break-words text-muted-foreground">{area.help}</span>}
          </button>
        );
      })}
    </div>
  );
}
