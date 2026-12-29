import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import type { ForkChangeStatus } from "@shared/fork-workbench";

const STATUS: Record<ForkChangeStatus, { letter: string; word: "modified" | "added" | "untracked" | "deleted" | "renamed" | "conflict"; tone: string }> = {
  M: { letter: "M", word: "modified", tone: "text-warning" },
  A: { letter: "A", word: "added", tone: "text-success" },
  "?": { letter: "A", word: "untracked", tone: "text-success" },
  D: { letter: "D", word: "deleted", tone: "text-destructive" },
  R: { letter: "R", word: "renamed", tone: "text-info" },
  U: { letter: "!", word: "conflict", tone: "text-destructive" },
};

export function ChangeMark({ status, className }: { status: ForkChangeStatus; className?: string }) {
  const { t } = useT("workbench");
  const { letter, word, tone } = STATUS[status];
  const label = t(($) => $.change[word]);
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
