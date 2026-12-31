"use client";

import { createContext, use, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { useWorkspaceSlug } from "@multica/core/paths";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import { agentListOptions, workspaceListOptions } from "@multica/core/workspace/queries";
import { lightOf, showsPicture, type ResolvedLight } from "../../../common/soul-light";
import { soulNameOf } from "../../../common/soul-shape";

export interface ChatSoul {
  agent: Agent;
  light: ResolvedLight;
}

const ChatSoulContext = createContext<ChatSoul | null>(null);

/** The light of the conversation's agent; null where its picture stays. */
export function useChatSoul(): ChatSoul | null {
  return use(ChatSoulContext);
}

export function ChatSoulProvider({ agentId, children }: { agentId?: string | null; children: ReactNode }) {
  const on = useChatLookStore((state) => state.souls) && Boolean(agentId);
  const slug = useWorkspaceSlug();
  const { data: workspaces } = useQuery({ ...workspaceListOptions(), enabled: on && Boolean(slug) });
  const wsId = workspaces?.find((workspace) => workspace.slug === slug)?.id ?? "";
  const { data: agents } = useQuery({ ...agentListOptions(wsId), enabled: on && Boolean(wsId) });
  const { data: runtimes } = useQuery({ ...runtimeListOptions(wsId), enabled: on && Boolean(wsId) });
  const found = on ? agents?.find((candidate) => candidate.id === agentId) : undefined;
  const agent = found && !showsPicture(found) ? found : undefined;
  const name = agent ? soulNameOf(agent, agents!, runtimes ?? []) : "";
  const soul = useMemo(() => (agent ? { agent, light: lightOf(agent, name) } : null), [agent, name]);
  return <ChatSoulContext value={soul}>{children}</ChatSoulContext>;
}
