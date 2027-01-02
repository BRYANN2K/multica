/**
 * The settings of the desktop app, in ten sections.
 *
 * This file only says which pages of before go where, in what order, and what
 * hides. The pages themselves are not rewritten: each block of a section is one
 * of them, or the part of one. An address of before (`?tab=preferences`) still
 * names a page; `placeOf` turns it into a section and a block.
 */

import type { MemberRole } from "@multica/core/types";

export const SECTION_IDS = [
  "you",
  "appearance",
  "notifications",
  "shortcuts",
  "workspace",
  "tasks",
  "connections",
  "agents",
  "tools",
  "advanced",
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

export type SectionGroup = "personal" | "workspace" | "device";

export const SECTION_GROUP: Record<SectionId, SectionGroup> = {
  you: "personal",
  appearance: "personal",
  notifications: "personal",
  shortcuts: "personal",
  workspace: "workspace",
  tasks: "workspace",
  connections: "workspace",
  agents: "workspace",
  tools: "device",
  advanced: "device",
};

/** What the sections are read from: never a name, always the state of this app and server. */
export interface SettingsState {
  role: MemberRole | null;
  /** The classic layout is on. */
  classic: boolean;
  /** The full window is turned off, which is the other way back to the old look. */
  fullWindowOff: boolean;
  canToggleLayout: boolean;
  /** Pages the host added (`browser`, `plan`, `tickets`…). */
  hostPages: ReadonlySet<string>;
  /** Pages of this device the shell added (`daemon`, `storage`, `updates`…). */
  devicePages: ReadonlySet<string>;
  voice: boolean;
  security: boolean;
  billing: boolean;
  plugins: boolean;
  /** A messaging app is set up on the server, or already connected. */
  channels: boolean;
  /** Connected apps exist on this server. */
  apps: boolean;
  guests: boolean;
  /** The Studio frame: agents and machines are of the space, beside the settings. */
  studio?: boolean;
}

export interface BlockDef {
  id: string;
  section: SectionId;
  /** The page of before this block stands for: its address and its search entries. */
  page: string;
  /** Shut until the person, a search or an old address opens it. */
  fold?: boolean;
  shows?: (state: SettingsState) => boolean;
}

const manages = (s: SettingsState) => s.role === "owner" || s.role === "admin";
const notGuest = (s: SettingsState) => s.role !== "guest";
const host = (page: string) => (s: SettingsState) => s.hostPages.has(page);
const device = (page: string) => (s: SettingsState) => s.devicePages.has(page);

/** Every block, in the order each section shows them: what is used most comes first. */
export const BLOCKS: readonly BlockDef[] = [
  { id: "account", section: "you", page: "profile" },
  { id: "region", section: "you", page: "preferences" },
  { id: "chat", section: "you", page: "preferences", shows: notGuest },

  { id: "appearance", section: "appearance", page: "appearance" },

  { id: "notifications", section: "notifications", page: "notifications" },

  { id: "shortcuts", section: "shortcuts", page: "shortcuts" },

  { id: "general", section: "workspace", page: "workspace", shows: manages },
  { id: "members", section: "workspace", page: "members", shows: manages },
  { id: "billing", section: "workspace", page: "billing", shows: (s) => s.billing && notGuest(s) },
  { id: "people-doors", section: "workspace", page: "workspace", shows: notGuest },

  { id: "factory", section: "tasks", page: "workflows", shows: notGuest },
  { id: "taxonomy", section: "tasks", page: "taxonomy", shows: notGuest },
  { id: "quick-actions", section: "tasks", page: "quick-actions", shows: notGuest },
  { id: "new-task", section: "tasks", page: "preferences" },
  { id: "reading", section: "tasks", page: "preferences" },
  { id: "step-library", section: "tasks", page: "workflows", fold: true, shows: manages },

  { id: "code", section: "connections", page: "code", shows: manages },
  { id: "tickets", section: "connections", page: "tickets", shows: (s) => notGuest(s) && s.hostPages.has("tickets") },
  { id: "project-repos", section: "connections", page: "code", shows: notGuest },
  { id: "mcp", section: "connections", page: "mcp", shows: manages },
  // Last: they may appear once the server has answered, and must push nothing down.
  { id: "plugins", section: "connections", page: "plugins", shows: (s) => s.plugins && manages(s) },
  { id: "channels", section: "connections", page: "channels", shows: (s) => s.channels && notGuest(s) },
  { id: "apps-door", section: "connections", page: "apps", shows: (s) => s.apps && notGuest(s) },

  // A guest sees no agent: there is none to choose.
  { id: "default-agent", section: "agents", page: "preferences", shows: notGuest },
  { id: "machine-doors", section: "agents", page: "runtimes", shows: notGuest },
  { id: "daemon", section: "agents", page: "daemon", shows: device("daemon") },

  { id: "browser", section: "tools", page: "browser", shows: host("browser") },
  { id: "terminals", section: "tools", page: "terminals", shows: host("terminals") },
  { id: "running-apps", section: "tools", page: "running-apps", shows: host("running-apps") },
  { id: "voice", section: "tools", page: "voice-input", shows: (s) => s.voice },

  { id: "thresholds", section: "advanced", page: "plan", fold: true, shows: (s) => notGuest(s) && s.hostPages.has("plan") },
  { id: "chat-runs", section: "advanced", page: "chat-runs", fold: true, shows: host("chat-runs") },
  { id: "pull-requests", section: "advanced", page: "chat-pulls", fold: true, shows: host("chat-pulls") },
  { id: "security", section: "advanced", page: "security", fold: true, shows: (s) => s.security && manages(s) },
  { id: "developer-access", section: "advanced", page: "access", fold: true },
  { id: "storage", section: "advanced", page: "storage", fold: true, shows: device("storage") },
  { id: "updates", section: "advanced", page: "updates", fold: true, shows: device("updates") },
  // Under the current layout it holds the full-window switch, under both the way to the classic one.
  { id: "classic", section: "advanced", page: "preferences", fold: true, shows: (s) => s.canToggleLayout || !s.classic },
  // Leaving and deleting, always last.
  { id: "danger", section: "advanced", page: "workspace", fold: true, shows: notGuest },
];

/** Host and device pages this map does not name yet go to Tools, so none is ever lost. */
export function extraBlocks(state: SettingsState): BlockDef[] {
  const named = new Set(BLOCKS.map((block) => block.page));
  return [...new Set([...state.hostPages, ...state.devicePages])]
    .filter((page) => !named.has(page))
    .map((page) => ({ id: `extra-${page}`, section: "tools" as const, page }));
}

/**
 * Where the blocks of "Agents and machines" go in the Studio frame, whose list
 * has the agents and the machines themselves: the doors to them are not drawn.
 */
const STUDIO_HOMES: Record<string, SectionId | null> = {
  "default-agent": "you",
  "new-task": "you",
  reading: "you",
  "machine-doors": null,
  daemon: "tools",
};

export function visibleBlocks(state: SettingsState): BlockDef[] {
  const shown = [...BLOCKS, ...extraBlocks(state)].filter((block) => block.shows?.(state) ?? true);
  if (!state.studio) return shown;
  return shown.flatMap((block) => {
    const home = STUDIO_HOMES[block.id];
    return home === undefined ? [block] : home ? [{ ...block, section: home }] : [];
  });
}

/** Blocks the Studio frame keeps behind a line of "Studios and steps": their page, by block. */
const STUDIO_PAGES: Record<string, string> = {
  taxonomy: "labels",
  "step-library": "labels",
  "quick-actions": "quick-actions",
};

/** The page of its own a block is on in the Studio frame, or null for its section's. */
export const studioPageOf = (state: SettingsState, block: string | null): string | null =>
  (state.studio && block && STUDIO_PAGES[block]) || null;

/** What is drawn at a place: its section's blocks, those of the same page. */
export function blocksAt(place: SettingsPlace, state: SettingsState): BlockDef[] {
  const page = studioPageOf(state, place.block);
  return visibleBlocks(state).filter((block) => block.section === place.section && studioPageOf(state, block.id) === page);
}

/** Lines of the Preferences page of before, by block. */
const PREFERENCE_ANCHORS: Record<string, string> = {
  region: "region",
  language: "region",
  timezone: "region",
  "desktop-links": "region",
  "auto-open-in-desktop": "region",
  "chat-agents": "chat",
  chat: "chat",
  "agent-prewarm": "chat",
  "running-agent-reply": "chat",
  "default-agent": "default-agent",
  comments: "reading",
  "comment-images": "reading",
  "auto-fold-agent-handoffs": "reading",
  "auto-fold-comments": "reading",
  "sticky-comment-bar": "reading",
  "issue-opening": "new-task",
  "new-tab": "new-task",
  issue: "new-task",
  layout: "classic",
};

/** Lines that are doors of a section, by the address search gives them. */
const DOORS: Record<string, string> = {
  "workspace#squads": "people-doors",
  "workspace#guests": "people-doors",
  "agents#default-agent": "default-agent",
  "agents#machines": "machine-doors",
  "agents#skills": "machine-doors",
  "connections#apps": "apps-door",
};

/** Where one page of before is now: its block, when it has one that is shown or not. */
export function blockIdOf(page: string, anchor: string | null): string | null {
  if (page === "preferences") return (anchor && PREFERENCE_ANCHORS[anchor]) || "region";
  if (page === "workspace" && (anchor === "leave" || anchor === "delete")) return "danger";
  if (page === "appearance" && anchor === "full-window") return "classic";
  if (page === "issue-statuses") return "step-library";
  if (anchor === "project-repositories") return "project-repos";
  if (page === "workflows" && anchor?.startsWith("row:")) return "step-library";
  const door = anchor ? DOORS[`${page}#${anchor}`] : undefined;
  if (door) return door;
  // The numbers moved to the factory: the page leaves for `/usage`, this is only what stands meanwhile.
  if (page === "usage" || page === "runtimes" || page === "skills") return "machine-doors";
  const own = BLOCKS.find((block) => block.page === page);
  return own?.id ?? null;
}

export interface SettingsPlace {
  section: SectionId;
  /** The block an address points at, or null for the section itself. */
  block: string | null;
}

const isSection = (value: string): value is SectionId => (SECTION_IDS as readonly string[]).includes(value);

/**
 * The section and block of an address. A block the person cannot see leaves its
 * section on top; a section with nothing in it gives way to the first.
 */
export function placeOf(tab: string, anchor: string | null, state: SettingsState): SettingsPlace {
  const blocks = visibleBlocks(state);
  const has = (section: SectionId) => blocks.some((block) => block.section === section);
  const first = () => SECTION_IDS.find(has) ?? "you";
  const at = (id: string | null): SettingsPlace | null => {
    const block = blocks.find((entry) => entry.id === id);
    return block ? { section: block.section, block: block.id } : null;
  };

  // A name that is both a section and a page of before (`workspace`, `appearance`)
  // stands for the section unless a line says more.
  if (isSection(tab) && !anchor) return { section: has(tab) ? tab : first(), block: null };
  const id = blockIdOf(tab, anchor);
  // A page this map does not name has its own block, under Tools.
  const named = at(id ?? `extra-${tab}`);
  if (named) return named;
  if (isSection(tab)) return { section: has(tab) ? tab : first(), block: null };
  const fallback = BLOCKS.find((block) => block.id === id)?.section;
  return { section: fallback && has(fallback) ? fallback : first(), block: null };
}
