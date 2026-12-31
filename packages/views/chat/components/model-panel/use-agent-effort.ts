import { useQuery } from "@tanstack/react-query";
import { useChatStore } from "@multica/core/chat";
import { useWorkspaceId } from "@multica/core/hooks";
import { runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import { pickModelEntry } from "../../../agents/components/inspector/thinking-prop-row";
import { useDiscussionModel } from "./use-discussion-model";

/** Where an agent's effort stands among its model's levels, 0 to 1, as the discussion
 *  in front runs it. Null when that is not known. */
export function useAgentEffort(of: Agent | null): number | null {
  const wsId = useWorkspaceId();
  const { agent } = useDiscussionModel(of, useChatStore((s) => s.activeSessionId));
  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const runtime = runtimes.find((r) => r.id === agent?.runtime_id);
  // Reads what the model menu already asked for: a picture never starts a discovery of its own.
  const { data: catalog } = useQuery({ ...runtimeModelsOptions(agent?.runtime_id ?? null), enabled: false });
  if (!agent || !catalog) return null;
  const thinking = pickModelEntry(catalog.models, agent.model, runtime?.provider ?? "")?.thinking;
  const levels = thinking?.supported_levels ?? [];
  if (levels.length < 2) return null;
  const level = agent.thinking_level || thinking?.default_level;
  const rank = levels.findIndex((l) => l.value === level);
  return rank < 0 ? null : rank / (levels.length - 1);
}
