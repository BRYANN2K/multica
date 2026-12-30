"use client";

// The color of the light the place is about: the one of the agent being talked
// to, at its effort, in the colors the lights themselves are drawn with.

import { useChatStore } from "@multica/core/chat";
import { useAgentEffort } from "../chat/components/model-panel/use-agent-effort";
import { colorOf } from "../common/soul-body";
import { useMainAgent } from "./use-main-agent";

const PALETTE = {
  cold: "var(--construct-cold)",
  warm: "var(--construct-warm)",
  hot: "var(--construct-hot)",
  trace: "var(--construct-trace)",
};

export function usePlaceLight(wsId: string): string {
  const { agents, available, sessions } = useMainAgent(wsId);
  const sessionId = useChatStore((s) => s.activeSessionId);
  const selected = useChatStore((s) => s.selectedAgentId);
  // The same choice as the chat's: the open session's agent, then the one picked.
  const session = sessions.find((s) => s.id === sessionId);
  const agent =
    agents.find((a) => a.id === session?.agent_id) ??
    available.find((a) => a.id === selected) ??
    available[0] ??
    null;
  return colorOf(useAgentEffort(agent), PALETTE);
}
