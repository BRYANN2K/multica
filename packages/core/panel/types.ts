// The right panel. What it shows follows the center: a "place". A view is a
// grid of blocks, or one free page written by an agent.

/** What the center shows. `id` is the task, chat, terminal, page or file. */
export interface PanelPlace {
  kind: PanelPlaceKind;
  id: string | null;
  projectId: string | null;
}

export const PANEL_PLACE_KINDS = ["overview", "issue", "chat", "terminal", "browser", "file"] as const;
export type PanelPlaceKind = (typeof PANEL_PLACE_KINDS)[number];

export type PanelBlockSize = "half" | "full";

export interface PanelBlock {
  /** Unique in its view. */
  id: string;
  /** A name of the block catalog. One this app does not know shows as such. */
  type: string;
  size: PanelBlockSize;
  /** What the block needs besides the place, e.g. `{ "text": "..." }`. */
  config?: Record<string, unknown>;
}

export interface PanelView {
  id: string;
  workspace_id: string;
  /** The person whose panel it is. */
  owner_id: string;
  title: string;
  /**
   * The usual view this one takes the place of ("overview", "issue"...), with
   * the person's own arrangement. Null for a view of its own.
   */
  slot: PanelPlaceKind | null;
  /** Where a view of its own shows. `place_id` null: everywhere of that kind. */
  place_kind: PanelPlaceKind;
  place_id: string | null;
  kind: "blocks" | "page";
  blocks: PanelBlock[];
  /** The free page. It runs with no key, no network and no way to act. */
  html: string | null;
  created_by_type: "member" | "agent";
  created_by_id: string;
  /** Who made what the view shows now; an undo brings back who made that. */
  changed_by_type: "member" | "agent";
  changed_by_id: string;
  /** Goes up by one on each change. Undo goes back to the one before. */
  revision: number;
  can_undo: boolean;
  created_at: string;
  updated_at: string;
}

export interface PanelViewInput {
  title: string;
  slot?: PanelPlaceKind | null;
  place_kind: PanelPlaceKind;
  place_id?: string | null;
  kind: "blocks" | "page";
  blocks?: PanelBlock[];
  html?: string | null;
}

export type PanelViewPatch = Partial<Pick<PanelViewInput, "title" | "blocks" | "html">>;
