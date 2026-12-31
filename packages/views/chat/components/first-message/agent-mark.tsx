"use client";

import { useWorkspaceId } from "@multica/core/hooks";
import type { Agent } from "@multica/core/types";
import type { AvatarSize } from "@multica/ui/lib/avatar-size";
import { ActorAvatar } from "../../../common/actor-avatar";
import { useAgentSoul } from "../../../common/soul-agent";
import { SoulOrb } from "../../../common/soul-orb";
import { useAgentEffort } from "../model-panel/use-agent-effort";

/** An agent's light, or its picture when its owner or the viewer prefers it. */
export function AgentMark({ agent, size, avatar }: { agent: Agent; size: number; avatar: AvatarSize }) {
  const { light } = useAgentSoul(useWorkspaceId(), agent.id);
  const effort = useAgentEffort(agent);
  if (!light) return <ActorAvatar actorType="agent" actorId={agent.id} size={avatar} profileLink={false} />;
  const { letters, seed, weave, hue } = light;
  return <SoulOrb name={letters} seed={seed} weave={weave} hue={hue} effort={effort} activity="rest" size={size} />;
}
