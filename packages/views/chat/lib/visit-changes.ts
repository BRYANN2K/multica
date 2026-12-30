import type { ChatVisit } from "@multica/core/chat/discussion-store";

export interface ChatChanges {
  pulls: { key: string; state: string }[];
  tasks: { ref: string; status: string }[];
  turns: number;
}

/** What moved since `previous`, or null when nothing did. A first visit has no changes. */
export function changesSince(
  previous: ChatVisit | undefined,
  now: Pick<ChatVisit, "pulls" | "tasks">,
  messages: readonly { role: string; created_at: string }[],
): ChatChanges | null {
  if (!previous) return null;
  const since = Date.parse(previous.at);
  const moved = (current: Record<string, string>, before: Record<string, string>) =>
    Object.entries(current).filter(([key, value]) => before[key] !== undefined && before[key] !== value);
  const changes: ChatChanges = {
    pulls: moved(now.pulls, previous.pulls).map(([key, state]) => ({ key, state })),
    tasks: moved(now.tasks, previous.tasks).map(([ref, status]) => ({ ref, status })),
    turns: messages.filter((m) => m.role === "assistant" && Date.parse(m.created_at) > since).length,
  };
  return changes.turns || changes.pulls.length || changes.tasks.length ? changes : null;
}
