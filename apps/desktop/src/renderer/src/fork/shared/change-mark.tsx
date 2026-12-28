import { cn } from "@multica/ui/lib/utils";
import type { ForkChangeStatus } from "@shared/fork-workbench";

const STATUS: Record<ForkChangeStatus, { letter: string; label: string; tone: string }> = {
  M: { letter: "M", label: "Modified", tone: "text-warning" },
  A: { letter: "A", label: "Added", tone: "text-success" },
  "?": { letter: "A", label: "New, not tracked yet", tone: "text-success" },
  D: { letter: "D", label: "Deleted", tone: "text-destructive" },
  R: { letter: "R", label: "Renamed", tone: "text-info" },
  U: { letter: "!", label: "Merge conflict", tone: "text-destructive" },
};

export function ChangeMark({ status, className }: { status: ForkChangeStatus; className?: string }) {
  const { letter, label, tone } = STATUS[status];
  return (
    <span title={label} aria-label={label} className={cn("w-3 shrink-0 text-center font-mono text-micro", tone, className)}>
      {letter}
    </span>
  );
}

export function LineCounts({ added, removed, className }: { added: number; removed: number; className?: string }) {
  if (added === 0 && removed === 0) return null;
  return (
    <span className={cn("flex shrink-0 gap-1.5 font-mono text-micro tabular-nums", className)}>
      {added > 0 ? <span className="text-success">+{added}</span> : null}
      {removed > 0 ? <span className="text-destructive">−{removed}</span> : null}
    </span>
  );
}
