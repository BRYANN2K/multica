import type { CardCriteria, CriterionState } from "@multica/core/issues/proofs";
import type { AgentTask, Attachment, Issue } from "@multica/core/types";

export type SegmentState = "held" | "failed" | "checking" | "todo";

export const SEGMENT_CLASS: Record<SegmentState, string> = {
  held: "bg-success",
  failed: "bg-destructive",
  checking: "bg-info animate-pulse motion-reduce:animate-none",
  todo: "bg-muted",
};

export function segmentState(row: CriterionState): SegmentState {
  if (row.verdict?.value === "held") return "held";
  if (row.verdict?.value === "not_held") return "failed";
  // A proof nobody judged yet is being checked.
  return !row.verdict && row.proof ? "checking" : "todo";
}

/** Null when there is nothing to count, or a table nobody could read. */
export function criteriaSegments(card: CardCriteria | null) {
  if (!card || card.unread.length > 0 || card.rows.length === 0) return null;
  const segments = card.rows.map((row) => ({ id: row.id, text: row.text, state: segmentState(row) }));
  return {
    segments,
    held: segments.filter((s) => s.state === "held").length,
    failed: segments.find((s) => s.state === "failed") ?? null,
  };
}

export function runningTask(tasks: readonly AgentTask[] | undefined): AgentTask | null {
  return tasks?.find((task) => task.status === "running") ?? null;
}

export function runStart(task: AgentTask): number {
  return Date.parse(task.started_at ?? task.dispatched_at ?? task.created_at);
}

/** Since when a card that asks for someone has not moved. */
export function waitStart(issue: Pick<Issue, "last_activity_at" | "updated_at">): number {
  return Date.parse(issue.last_activity_at ?? issue.updated_at);
}

/** `3:35`, then `1:02:09`: the clock of a run that goes on. */
export function formatRunning(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/** The newest image among a card's files. */
export function latestPicture(attachments: readonly Attachment[] | undefined): Attachment | null {
  let latest: Attachment | null = null;
  for (const file of attachments ?? []) {
    if (!file.content_type.startsWith("image/")) continue;
    if (!latest || file.created_at > latest.created_at) latest = file;
  }
  return latest;
}
