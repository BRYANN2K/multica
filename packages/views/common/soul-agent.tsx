"use client";

/** An agent's light where the agent is shown: which body, which state. */

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAgentPresenceDetail } from "@multica/core/agents";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes";
import { describeRateLimitWindow } from "@multica/core/runtimes/rate-limits";
import type { Agent, AgentName } from "@multica/core/types";
import { agentListOptions, agentNameListOptions } from "@multica/core/workspace/queries";
import { resolvePublicFileUrl } from "@multica/core/workspace/avatar-url";
import { addActorPictureSource } from "@multica/ui/lib/actor-picture";
import { lightOf, showsPicture, soulStateOf, type ResolvedLight } from "./soul-light";
import type { SoulActivity } from "./soul-orb";
import { soulNameOf } from "./soul-shape";
import { soulStill, soulThemeVersion, subscribeSoulTheme } from "./soul-still";

const NONE: never[] = [];

/**
 * The agents of a workspace, the ones met but not listed included, and the name
 * each light is made from.
 */
function useSoulDirectory(wsId: string) {
  const { data: agents, isLoading } = useQuery({ ...agentListOptions(wsId), enabled: !!wsId });
  const { data: names } = useQuery({ ...agentNameListOptions(wsId), enabled: !!wsId });
  const all = useMemo<(Agent | AgentName)[]>(() => [...(agents ?? NONE), ...(names ?? NONE)], [agents, names]);
  // Only namesakes are told apart by where they run.
  const namesakes = useMemo(() => new Set(all.map((a) => a.name.trim().toLowerCase())).size < all.length, [all]);
  const { data: runtimes } = useQuery({ ...runtimeListOptions(wsId), enabled: !!wsId && namesakes });
  const soulName = useCallback(
    (agent: Agent | AgentName) => (namesakes ? soulNameOf(agent, all, runtimes ?? NONE) : agent.name),
    [all, namesakes, runtimes],
  );
  return { all, soulName, loading: isLoading };
}

/** What makes an agent's body while it has no letters of its own. */
export function useSoulName(wsId: string, agent: Agent | AgentName): string {
  return useSoulDirectory(wsId).soulName(agent);
}

export interface AgentSoul {
  /** Undefined for an agent the workspace does not tell about. */
  agent: Agent | AgentName | undefined;
  /** Null when its picture is shown instead: by its owner's choice or the viewer's. */
  light: ResolvedLight | null;
  loading: boolean;
}

export function useAgentSoul(wsId: string, agentId: string): AgentSoul {
  const souls = useChatLookStore((s) => s.souls);
  const { all, soulName, loading } = useSoulDirectory(wsId);
  const agent = all.find((a) => a.id === agentId);
  const name = agent ? soulName(agent) : "";
  const light = useMemo(
    () => (souls && agent && !showsPicture(agent) ? lightOf(agent, name) : null),
    [agent, name, souls],
  );
  return { agent, light, loading };
}

/** What a light shows for an agent that is not followed run by run. */
export function useAgentSoulState(wsId: string, agent: Agent | AgentName | undefined): SoulActivity {
  const full = agent && "runtime_id" in agent ? agent : undefined;
  const presence = useAgentPresenceDetail(wsId, agent?.id);
  const { data: quotas } = useQuery({ ...workspaceRuntimeRateLimitsOptions(wsId), enabled: !!wsId });
  const limits = full?.runtime_id ? quotas?.rate_limits[full.runtime_id] : undefined;
  const outOfQuota = !!limits?.windows.some((w) => describeRateLimitWindow(w, limits.observed_at, Date.now()).limited);
  if (!full) return "rest";
  return soulStateOf({
    archived: !!full.archived_at,
    unbound: full.runtime_bound === false || !full.runtime_id,
    ...(presence === "loading" ? {} : { availability: presence.availability, workload: presence.workload }),
    outOfQuota,
  });
}

/**
 * Draws agents as their lights wherever only a name and a picture are at hand.
 * Mount once in a resolved workspace.
 */
export function SoulPictureSource({ wsId }: { wsId: string }) {
  const souls = useChatLookStore((s) => s.souls);
  const { all, soulName } = useSoulDirectory(wsId);
  const theme = useSyncExternalStore(subscribeSoulTheme, soulThemeVersion, () => 0);
  useEffect(() => {
    if (!souls || all.length === 0) return;
    const named = new Map<string, (Agent | AgentName)[]>();
    for (const agent of all) {
      const list = named.get(agent.name);
      if (list) list.push(agent);
      else named.set(agent.name, [agent]);
    }
    const has = (agent: Agent | AgentName, url: string) =>
      agent.avatar_url === url || resolvePublicFileUrl(agent.avatar_url) === url;
    return addActorPictureSource(({ name, avatarUrl, size }) => {
      const list = named.get(name);
      if (!list) return null;
      const agent = avatarUrl ? list.find((a) => has(a, avatarUrl)) : list[0];
      // A picture that is not this agent's belongs to another of that name.
      if (!agent || showsPicture(agent)) return null;
      return soulStill(lightOf(agent, soulName(agent)), size);
    });
  }, [all, soulName, souls, theme]);
  return null;
}
