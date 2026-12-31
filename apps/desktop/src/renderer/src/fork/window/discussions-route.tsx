// `chat/all/:agentId`: every discussion of one agent, opened from the side list.

import { useParams, useSearchParams } from "react-router-dom";
import { AgentDiscussions, DISCUSSION_TABS, type DiscussionTab } from "@multica/views/window";

export function DiscussionsRoute() {
  const { agentId = "" } = useParams();
  const [query] = useSearchParams();
  const asked = query.get("tab") as DiscussionTab | null;
  const tab = asked && DISCUSSION_TABS.includes(asked) ? asked : "all";
  // One view per agent and tab asked for: what was typed there does not follow to another.
  return <AgentDiscussions key={`${agentId}:${tab}`} agentId={agentId} initialTab={tab} />;
}
