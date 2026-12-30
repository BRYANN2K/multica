"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { useWorkspaceId } from "@multica/core/hooks";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import type { AvatarSize } from "@multica/ui/lib/avatar-size";
import { ActorAvatar } from "../../../common/actor-avatar";
import { SoulOrb } from "../../../common/soul-orb";
import { soulNameOf } from "../../../common/soul-shape";
import { useAgentEffort } from "../model-panel/use-agent-effort";

/** The name that makes an agent's light, told apart from others called the same. */
export function useSoulName(): (agent: Agent) => string {
  const wsId = useWorkspaceId();
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  return useCallback((agent: Agent) => soulNameOf(agent, agents, runtimes), [agents, runtimes]);
}

/** An agent's light, or its picture when the person turned the lights off. */
export function AgentMark({ agent, size, avatar }: { agent: Agent; size: number; avatar: AvatarSize }) {
  const souls = useChatLookStore((s) => s.souls);
  const soulName = useSoulName();
  const effort = useAgentEffort(agent);
  if (!souls) return <ActorAvatar actorType="agent" actorId={agent.id} size={avatar} profileLink={false} />;
  return <SoulOrb name={soulName(agent)} effort={effort} activity="rest" size={size} />;
}
