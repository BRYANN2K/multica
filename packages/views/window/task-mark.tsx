import { cn } from "@multica/ui/lib/utils";
import type { SideState } from "./side-model";

const RADIUS = 6;
const LENGTH = 2 * Math.PI * RADIUS;
/** An arc long enough to be seen turning, before any criterion holds. */
const LEAST = 0.25;

const COLOR: Record<SideState, string> = {
  waiting: "text-warning",
  working: "text-success",
  nobody: "text-warning",
  blocked: "text-faint-foreground",
  queued: "text-faint-foreground",
  backlog: "text-faint-foreground",
};

/**
 * The state of a task, as a ring: a dot when it waits for the person, a turning
 * arc while an agent works, as long as the share of criteria held.
 */
export function TaskMark({ state, held = 0, label, className }: { state: SideState; held?: number; label: string; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={label} data-state={state} className={cn("size-3.5 shrink-0", COLOR[state], className)}>
      <circle cx="8" cy="8" r={RADIUS} fill="none" stroke="currentColor" strokeWidth="2" className={cn(state === "working" && "opacity-25", COLOR[state] === "text-faint-foreground" && "opacity-70")} />
      {state === "waiting" && <circle cx="8" cy="8" r="2.5" fill="currentColor" />}
      {state === "working" && (
        <circle
          cx="8"
          cy="8"
          r={RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={`${Math.max(LEAST, held) * LENGTH} ${LENGTH}`}
          className="origin-center animate-spin motion-reduce:animate-none"
        />
      )}
    </svg>
  );
}
