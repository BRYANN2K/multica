"use client";

import { useRef, useState, type ReactNode } from "react";
import { paletteColor } from "@multica/core/appearance";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { Input } from "@multica/ui/components/ui/input";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { STEP_ICON_NAMES, STEP_ICONS } from "./step-icons";

/** The named drawings a step can carry, with search over their translated names. */
export function StepIconSearch({
  value,
  color,
  onPick,
}: {
  value: string;
  color?: string | null;
  onPick: (icon: string) => void;
}) {
  const { t } = useT("factory");
  const [query, setQuery] = useState("");
  const label = (name: string) => t(($) => $.icons[name as keyof typeof $.icons]);
  const wanted = query.trim().toLocaleLowerCase();
  const found = STEP_ICON_NAMES.filter((name) => !wanted || name.includes(wanted) || label(name).toLocaleLowerCase().includes(wanted));
  return (
    <div className="space-y-2">
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label={t(($) => $.icon_search)}
        placeholder={t(($) => $.icon_search)}
        className="h-8"
      />
      <div className="max-h-44 overflow-y-auto p-0.5">
        {found.length === 0 ? (
          <p className="py-3 text-center text-caption text-muted-foreground">{t(($) => $.icon_none)}</p>
        ) : (
          <div role="group" aria-label={t(($) => $.icon_more)} className="grid grid-cols-8 gap-1">
            {found.map((name) => {
              const Icon = STEP_ICONS[name]!;
              const on = value === name;
              return (
                <TooltipHint key={name} label={label(name)}>
                  <button
                    type="button"
                    aria-label={label(name)}
                    aria-pressed={on}
                    onClick={() => onPick(name)}
                    className={cn(
                      "flex aspect-square items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                      on && "bg-accent text-foreground ring-1 ring-ring",
                    )}
                    style={on && color ? { color: paletteColor(color) } : undefined}
                  >
                    <Icon aria-hidden className="size-4" />
                  </button>
                </TooltipHint>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** The grid folded behind the current icon, which opens it. */
export function StepIconFold({
  current,
  beside,
  ...search
}: Parameters<typeof StepIconSearch>[0] & {
  /** How the step looks now. */
  current: ReactNode;
  /** What else sits on the icon's line. */
  beside?: ReactNode;
}) {
  const { t } = useT("factory");
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <TooltipHint label={t(($) => $.icon_change)}>
          <button
            ref={trigger}
            type="button"
            aria-label={t(($) => $.icon_change)}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={cn("flex size-8 items-center justify-center rounded-md border border-surface-border hover:bg-accent", open && "bg-accent")}
          >
            {current}
          </button>
        </TooltipHint>
        {beside}
      </div>
      {open && (
        <div
          onKeyDown={(event) => {
            // Closes the grid, not the panel around it.
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <StepIconSearch
            {...search}
            onPick={(icon) => {
              search.onPick(icon);
              close();
            }}
          />
        </div>
      )}
    </div>
  );
}
