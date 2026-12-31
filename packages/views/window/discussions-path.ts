/** A new discussion with an agent that stays on the discussions, their list beside it, instead of leading home. */
export const newDiscussionPath = (agentPath: string): string => `${agentPath}&here=1`;

/** Every discussion of one agent, on the desktop window's own page. */
export const discussionsPath = (chatPath: string, agentId: string, tab?: "unread" | "archived"): string =>
  `${chatPath}/all/${encodeURIComponent(agentId)}${tab ? `?tab=${tab}` : ""}`;
