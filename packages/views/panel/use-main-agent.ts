import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useChatStore } from "@multica/core/chat";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { issueDetailOptions } from "@multica/core/issues/queries";
import type { PanelPlace } from "@multica/core/panel";
import { projectListOptions } from "@multica/core/projects";
import type { Agent } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { pickMainAgent } from "./view-model";

/** The agent the panel talks to. */
export function useMainAgent(wsId: string, place: PanelPlace): Agent | null {
  const chosen = useChatStore((s) => s.quickChatAgentId);
  const { data: agents } = useQuery(agentListOptions(wsId));
  const { data: sessions } = useQuery(chatSessionsOptions(wsId));
  const { data: projects } = useQuery(projectListOptions(wsId));
  const issueId = place.kind === "issue" ? place.id : null;
  const { data: issue } = useQuery({ ...issueDetailOptions(wsId, issueId ?? ""), enabled: !!issueId });

  return useMemo(
    () => pickMainAgent(place, { agents, sessions, projects, issue, chosen }),
    [agents, sessions, projects, issue, chosen, place],
  );
}
