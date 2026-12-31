"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useChatStore } from "@multica/core/chat";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { issueDetailOptions } from "@multica/core/issues/queries";
import type { PanelPlace } from "@multica/core/panel";
import { projectListOptions } from "@multica/core/projects";
import { agentListOptions, memberListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { canAssignAgent } from "../issues/components/pickers/assignee-picker";
import { pickMainAgent } from "./main-agent";
import { useWindowHost } from "./window-host";

/** A place that holds only the project the window is on, or null when it is on none. */
export function useProjectPlace(): PanelPlace | null {
  const projectId = useWindowHost()?.place.projectId ?? null;
  return useMemo(() => (projectId ? { kind: "overview", id: null, projectId } : null), [projectId]);
}

/** The agents the person can talk to, and the one the window speaks to from `place`. */
export function useMainAgent(wsId: string, place?: PanelPlace | null) {
  const userId = useAuthStore((s) => s.user?.id);
  const chosen = useChatStore((s) => s.quickChatAgentId);
  const agents = useQuery(agentListOptions(wsId));
  const members = useQuery(memberListOptions(wsId));
  const squads = useQuery(squadListOptions(wsId));
  const sessions = useQuery(chatSessionsOptions(wsId));
  const { data: projects } = useQuery(projectListOptions(wsId));
  const issueId = place?.kind === "issue" ? place.id : null;
  const { data: issue } = useQuery({ ...issueDetailOptions(wsId, issueId ?? ""), enabled: !!issueId });
  const role = members.data?.find((member) => member.user_id === userId)?.role;
  const available = useMemo(
    () => (agents.data ?? []).filter((agent) => !agent.archived_at && canAssignAgent(agent, userId, role)),
    [agents.data, userId, role],
  );
  const main = useMemo(
    () =>
      pickMainAgent(available, { squads: squads.data, sessions: sessions.data, projects, issue, chosen }, place),
    [available, squads.data, sessions.data, projects, issue, chosen, place],
  );
  return { agents: agents.data ?? [], loaded: agents.isSuccess, available, main, sessions: sessions.data ?? [] };
}
