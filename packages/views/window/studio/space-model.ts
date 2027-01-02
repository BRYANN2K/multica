// Which entry of the space an address stands on, with nothing drawn.

/** The entries of "The space", in their order. */
export const SPACE_ENTRIES = ["agents", "machines", "skills", "documents", "automations", "usage"] as const;
export type SpaceEntry = (typeof SPACE_ENTRIES)[number];

const PAGES: Record<string, SpaceEntry | "settings" | "door"> = {
  agents: "agents",
  runtimes: "machines",
  skills: "skills",
  docs: "documents",
  autopilots: "automations",
  usage: "usage",
  results: "usage",
  settings: "settings",
  // Reached through the doors of those pages: the list stays, nothing is lit.
  squads: "door",
  apps: "door",
  members: "door",
};

/** Null for an address outside the space, which has no list at its left. */
export function spaceEntryOf(url: string): SpaceEntry | "settings" | "door" | null {
  const [path = "", query = ""] = url.split("#")[0]!.split("?");
  const [, , page = "", id] = path.split("/");
  // The numbers are drawn on the factory's own page.
  if ((page === "issues" || page === "factory") && !id) {
    return new URLSearchParams(query).get("measures") === "1" ? "usage" : null;
  }
  return PAGES[page] ?? null;
}
