import type { PanelPlace } from "@multica/core/panel";
import type { Agent, ChatSession, Issue, Project, Squad } from "@multica/core/types";

export interface MainAgentSources {
  squads?: readonly Squad[];
  sessions?: readonly ChatSession[];
  projects?: readonly Project[];
  /** The issue of the place, when the place is one. */
  issue?: Issue;
  /** The default agent chosen in the settings. */
  chosen?: string | null;
}

/** The session that moved last, among the pinned ones when there is one. */
function latestTalked(sessions: readonly ChatSession[], byId: (id: string) => Agent | undefined): Agent | undefined {
  const talked = sessions
    .filter((session) => session.status !== "archived" && byId(session.agent_id))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated_at.localeCompare(a.updated_at));
  return talked[0] && byId(talked[0].agent_id);
}

/**
 * The agent the window speaks to: the lead of the place's project, the agent of
 * the place, the default one the person chose, the leader of the largest squad,
 * the latest talked to, the first. `agents` are those the person may talk to.
 */
export function pickMainAgent(
  agents: readonly Agent[],
  { squads = [], sessions = [], projects = [], issue, chosen }: MainAgentSources,
  place?: PanelPlace | null,
): Agent | null {
  const ids = new Map(agents.map((agent) => [agent.id, agent]));
  const byId = (id: string | null | undefined) => (id ? ids.get(id) : undefined);
  const chat = place?.kind === "chat" ? sessions.find((session) => session.id === place.id) : undefined;
  const projectId = place?.projectId ?? issue?.project_id ?? chat?.project_id;
  const largest = squads
    .filter((squad) => !squad.archived_at && byId(squad.leader_id))
    .sort((a, b) => (b.member_count ?? 0) - (a.member_count ?? 0))[0];
  return (
    byId(projects.find((project) => project.id === projectId)?.lead_agent_id) ??
    byId(issue?.assignee_type === "agent" ? issue.assignee_id : null) ??
    byId(chat?.agent_id) ??
    byId(chosen) ??
    byId(largest?.leader_id) ??
    latestTalked(sessions, byId) ??
    agents[0] ??
    null
  );
}
