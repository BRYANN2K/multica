"use client";

import { selectConversationStarters } from "@multica/core/agents";
import type { Agent } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { useFallbackConversationStarters } from "../conversation-starter-list";

/** The agent's starters, under the message box. */
export function FirstStarters({
  agent,
  onPick,
  hidden,
  leavingTop,
}: {
  agent: Agent;
  onPick: (prompt: string) => void;
  /** Out of the way while an agent is being chosen. */
  hidden: boolean;
  /** The message left: they fade where they stood. */
  leavingTop: number | null;
}) {
  const { t } = useT("chat");
  const fallback = useFallbackConversationStarters();
  const { starters } = selectConversationStarters(agent.conversation_starters, fallback);
  const leaving = leavingTop !== null;

  return (
    <div
      data-first-overlay="below"
      role="group"
      aria-label={t(($) => $.conversation_starters.aria_label)}
      inert={leaving || hidden}
      style={leaving ? { top: leavingTop } : undefined}
      className={cn(
        "z-10 flex flex-wrap content-start justify-center gap-2 px-5 pt-1 transition-opacity duration-150 motion-reduce:transition-none",
        leaving ? "pointer-events-none absolute inset-x-0" : "relative min-h-[calc(26.5%-4rem)] flex-[1_1_0] overflow-y-auto",
        (leaving || hidden) && "opacity-0",
      )}
    >
      {starters.map((starter, index) => (
        <button
          key={index}
          type="button"
          onClick={() => onPick(starter.prompt)}
          className="h-8 max-w-full truncate rounded-lg border border-border bg-surface/80 px-3 py-1 text-label text-foreground outline-none backdrop-blur-md transition-colors duration-150 hover:border-foreground/25 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid motion-reduce:transition-none"
        >
          {starter.label}
        </button>
      ))}
    </div>
  );
}
