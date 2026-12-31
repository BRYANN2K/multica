"use client";

/** The app's select, taking its choices as a list. */

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { cn } from "@multica/ui/lib/utils";

export interface FactorySelectProps {
  /** Its accessible name. */
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}

export function FactorySelect({ label, value, options, onChange, disabled, className }: FactorySelectProps) {
  return (
    <Select value={value} items={options as { value: string; label: string }[]} disabled={disabled} onValueChange={(next) => onChange(next ?? "")}>
      <SelectTrigger size="sm" aria-label={label} className={cn("max-w-full min-w-0 text-caption text-foreground", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start" className="max-w-80 min-w-(--anchor-width) w-auto">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span dir="auto" className="truncate">{option.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
