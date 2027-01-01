"use client";

/** One choice among a few, each with a line of its own: a radio group. */

import type { ReactNode } from "react";
import { Check } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { Badge } from "@multica/ui/components/ui/badge";

export interface Choice {
  value: string;
  title: ReactNode;
  hint?: ReactNode;
  mark?: ReactNode;
  tag?: string;
}

export function ChoiceList({
  label,
  value,
  choices,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  choices: readonly Choice[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const chosen = choices.findIndex((c) => c.value === value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-col gap-2"
      onKeyDown={(event) => {
        const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
        if (!step || disabled) return;
        event.preventDefault();
        const next = (Math.max(chosen, 0) + step + choices.length) % choices.length;
        onChange(choices[next]!.value);
        event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
      }}
    >
      {choices.map((choice, index) => {
        const checked = choice.value === value;
        return (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked || (chosen < 0 && index === 0) ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(choice.value)}
            className={cn(
              "flex min-w-0 items-center gap-3 rounded-card border px-3 py-2 text-left outline-none",
              "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:opacity-60",
              checked ? "border-brand bg-brand/10" : "hover:bg-accent/50",
            )}
          >
            <span
              aria-hidden
              className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border", checked && "border-brand bg-brand text-brand-foreground")}
            >
              {checked && <Check className="size-3" />}
            </span>
            {choice.mark}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-label font-medium">{choice.title}</span>
              {choice.hint && <span className="block text-caption text-muted-foreground">{choice.hint}</span>}
            </span>
            {choice.tag && <Badge variant="secondary">{choice.tag}</Badge>}
          </button>
        );
      })}
    </div>
  );
}
