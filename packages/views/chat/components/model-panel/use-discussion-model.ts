import { useQuery } from "@tanstack/react-query";
import { applicableChatModel, useDraftChatModel, withChatModel } from "@multica/core/chat/model";
import { chatProjectSessionOptions, chatSessionsOptions } from "@multica/core/chat/queries";
import { useConfigStore } from "@multica/core/config";
import { useWorkspaceId } from "@multica/core/hooks";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { Agent, ChatModelOverride } from "@multica/core/types";

/**
 * The model one discussion runs on. `discussionId` is its id, null before its
 * first message (the choice waits in the store), undefined where there is no
 * discussion. A server that keeps no model per discussion leaves the agent as is.
 */
export function useDiscussionModel(agent: Agent | null, discussionId: string | null | undefined) {
  const wsId = useWorkspaceId();
  const supported = useConfigStore((s) => s.chatModelSupported);
  const perDiscussion = supported && discussionId !== undefined;
  const draft = useDraftChatModel((s) => s.draft);
  const reads = perDiscussion && !!discussionId;
  const { data: listed } = useQuery({
    ...chatSessionsOptions(wsId),
    select: (sessions) => sessions.find((s) => s.id === discussionId) ?? null,
    enabled: reads,
  });
  // A project's own discussion is not in the list: it is read alone.
  const { data: own } = useQuery({
    ...chatProjectSessionOptions(wsId, discussionId ?? ""),
    enabled: reads && listed === null,
  });
  const kept = (listed ?? own)?.model_override ?? null;
  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const stored: ChatModelOverride | null = !perDiscussion ? null : discussionId ? kept : draft;
  const override = applicableChatModel(agent, stored, runtimes);
  return {
    /** This surface chooses for one discussion, not for the agent. */
    perDiscussion,
    override,
    /** A choice is stored that no longer fits the agent: its own model is used. */
    stale: !!stored && !!agent && stored.agent_id === agent.id && !override,
    /** The agent as this discussion runs it. */
    agent: agent && override ? withChatModel(agent, override) : agent,
    runtimes,
  };
}
