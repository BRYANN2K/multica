import type { AgentAvailability } from "@multica/core/agents";
import type { TaskMessagePayload } from "@multica/core/types";
import type { SoulActivity } from "../../../common/soul-orb";
import type { ThinkingStepEntry } from "../../lib/thinking-steps";
import { pickStageKeys, type ChatToolKey } from "../chat-stage";

/** Where the turn stands: working, its answer arriving, or over. */
export type SoulTurnPhase = "working" | "writing" | "done" | "failed";

const TOOL_ACTIVITY: Record<ChatToolKey, SoulActivity> = {
  running_command: "running",
  reading_files: "reading",
  searching_code: "searching",
  making_edits: "editing",
  searching_web: "browsing",
  // A tool the app does not know is still work being run.
  fallback: "running",
};

/** What a light shows for a turn, from the same decision as the stage label. */
export function soulActivityOf({
  phase,
  status,
  messages = [],
  availability,
  held = false,
}: {
  phase: SoulTurnPhase;
  status?: string;
  messages?: readonly Partial<TaskMessagePayload>[];
  availability?: AgentAvailability;
  held?: boolean;
}): SoulActivity {
  if (phase !== "working") return phase;
  if (held) return "waiting";
  const { stageKey, toolKey } = pickStageKeys(status, messages, availability);
  if (toolKey) return TOOL_ACTIVITY[toolKey];
  if (stageKey === "offline") return "offline";
  if (stageKey === "thinking") return "thinking";
  if (stageKey === "typing") return "writing";
  // Reconnecting, retrying, queued, starting, another task's folder.
  return "waiting";
}

/** The tool and target of the last call among the steps, preferring one still open. */
export function soulActionOf(entries: readonly ThinkingStepEntry[], open: ReadonlySet<string>): string | undefined {
  const calls = entries.filter((entry) => entry.kind === "search" || (entry.kind === "step" && entry.call));
  const entry = calls.findLast((call) => open.has(call.key)) ?? calls.at(-1);
  if (!entry) return undefined;
  if (entry.kind === "search") {
    if (entry.toolCall) {
      const call = entry.toolCall;
      const name = call.kind === "skill" ? call.name : call.tool;
      return entry.toolCallSummary ? `${name} · ${entry.toolCallSummary}` : name;
    }
    return (open.has(entry.key) && entry.activeLabel) || entry.label;
  }
  if (entry.kind !== "step") return undefined;
  const parts = entry.commandParts;
  return parts ? [parts.prefix, parts.command, parts.suffix].filter(Boolean).join(" ") : entry.label;
}
