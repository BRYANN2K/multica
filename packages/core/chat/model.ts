/**
 * The model of a discussion: which stored choice applies to an agent, what the
 * agent looks like under it, and what to store after a pick.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registerDraftCleanup } from "../drafts/cleanup-registry";
import { defaultStorage } from "../platform/storage";
import { createWorkspaceAwareStorage, registerForWorkspaceRehydration } from "../platform/workspace-storage";
import type { Agent, AgentRuntime, ChatModelOverride } from "../types";

interface DraftChatModel {
  draft: ChatModelOverride | null;
  setDraft: (draft: ChatModelOverride | null) => void;
}

/** The choice made for the discussion not started yet, stored on it as soon as
 *  its first message creates it. It names its agent, so it never applies to
 *  another one. Kept per workspace across a reload, like the words typed. */
export const useDraftChatModel = create<DraftChatModel>()(
  persist((set) => ({ draft: null, setDraft: (draft) => set({ draft }) }), {
    name: "multica_chat_model_draft",
    storage: createJSONStorage(() => createWorkspaceAwareStorage(defaultStorage)),
    // A workspace with no choice of its own has none, not the last one's.
    merge: (persisted, current) => ({
      ...current,
      draft: (persisted as Partial<DraftChatModel> | undefined)?.draft ?? null,
    }),
  }),
);

registerForWorkspaceRehydration(() => useDraftChatModel.persist.rehydrate());
registerDraftCleanup({
  storageKey: "multica_chat_model_draft",
  workspaceScoped: true,
  resetInMemory: () => useDraftChatModel.setState({ draft: null }),
});

/** The stored choice when it still fits this agent, else null. The server drops
 *  it the same way when the discussion changed agent or its runtime changed kind. */
export function applicableChatModel(
  agent: Agent | null,
  override: ChatModelOverride | null | undefined,
  runtimes: AgentRuntime[],
): ChatModelOverride | null {
  if (!agent || !override || override.agent_id !== agent.id) return null;
  // Not loaded yet: take the choice as stored rather than show the agent's.
  if (runtimes.length === 0) return override;
  const runtime = runtimes.find((r) => r.id === (override.runtime_id || agent.runtime_id));
  return runtime?.provider === override.provider ? override : null;
}

/** The agent as this discussion runs it. */
export function withChatModel(agent: Agent, override: ChatModelOverride): Agent {
  return {
    ...agent,
    runtime_id: override.runtime_id || agent.runtime_id,
    model: override.model,
    thinking_level: override.thinking_level,
    service_tier: override.service_tier,
  };
}

/** The choice to store after a pick made on `shown`; null when it is the
 *  agent's own again. */
export function nextChatModel(
  agent: Agent,
  shown: Agent,
  update: Record<string, string>,
  runtimes: AgentRuntime[],
): ChatModelOverride | null {
  const runtimeId = update.runtime_id ?? shown.runtime_id;
  const model = update.model ?? shown.model ?? "";
  const thinking = update.thinking_level ?? shown.thinking_level ?? "";
  const tier = update.service_tier ?? shown.service_tier ?? "";
  if (
    runtimeId === agent.runtime_id &&
    model === (agent.model ?? "") &&
    thinking === (agent.thinking_level ?? "") &&
    tier === (agent.service_tier ?? "")
  ) {
    return null;
  }
  return {
    agent_id: agent.id,
    provider: runtimes.find((r) => r.id === runtimeId)?.provider ?? "",
    ...(runtimeId !== agent.runtime_id ? { runtime_id: runtimeId ?? undefined } : {}),
    model,
    thinking_level: thinking,
    service_tier: tier,
  };
}
