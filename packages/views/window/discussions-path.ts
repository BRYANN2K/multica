/** Every discussion of one agent, on the desktop window's own page. */
export const discussionsPath = (chatPath: string, agentId: string, tab?: "unread" | "archived"): string =>
  `${chatPath}/all/${encodeURIComponent(agentId)}${tab ? `?tab=${tab}` : ""}`;
