import type { PanelBlock, PanelBlockSize, PanelPlace, PanelView } from "@multica/core/panel";
import type { Agent, ChatSession, Issue, Project } from "@multica/core/types";
import type { BlockType } from "./block-types";
import { DEFAULT_BLOCKS } from "./view-defaults";

export interface PanelTab {
  /** "place", "overview" or the view's id. */
  key: string;
  /** The person's arrangement or an agent's view. Null for an untouched usual one. */
  view: PanelView | null;
  /** The usual view it is, or takes the place of. Null for a view of its own. */
  slot: PanelPlace["kind"] | null;
}

const newestFirst = (a: PanelView, b: PanelView) => b.updated_at.localeCompare(a.updated_at);

function slotView(views: readonly PanelView[], slot: PanelPlace["kind"], placeId: string | null): PanelView | null {
  const own = views.filter((view) => view.slot === slot).sort(newestFirst);
  return own.find((view) => placeId && view.place_id === placeId) ?? own.find((view) => view.place_id === null) ?? null;
}

/** A view of its own shows on its place; one written for the whole workspace shows everywhere. */
function showsOn(view: PanelView, place: PanelPlace): boolean {
  if (view.slot) return false;
  if (view.place_id !== null) return view.place_kind === place.kind && view.place_id === place.id;
  return view.place_kind === "overview" || view.place_kind === place.kind;
}

/** The view of the place, then the whole, then the others, oldest first. */
export function panelTabs(views: readonly PanelView[], place: PanelPlace): PanelTab[] {
  const tabs: PanelTab[] = [];
  if (place.kind !== "overview") {
    tabs.push({ key: "place", slot: place.kind, view: slotView(views, place.kind, place.id) });
  }
  tabs.push({ key: "overview", slot: "overview", view: slotView(views, "overview", null) });
  const own = views.filter((view) => showsOn(view, place)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const view of own) tabs.push({ key: view.id, slot: null, view });
  return tabs;
}

/** The person's choice when this place offers it, else the first tab. The choice itself is kept. */
export function selectedTab(choice: string, tabs: readonly PanelTab[]): PanelTab {
  return tabs.find((tab) => tab.key === choice) ?? tabs[0]!;
}

export function blocksOf(tab: PanelTab): PanelBlock[] {
  return tab.view ? tab.view.blocks : tab.slot ? DEFAULT_BLOCKS[tab.slot] : [];
}

export function moveBlock(blocks: readonly PanelBlock[], id: string, to: number): PanelBlock[] {
  const from = blocks.findIndex((block) => block.id === id);
  if (from < 0) return [...blocks];
  const next = [...blocks];
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, moved!);
  return next;
}

export const resizeBlock = (blocks: readonly PanelBlock[], id: string, size: PanelBlockSize): PanelBlock[] =>
  blocks.map((block) => (block.id === id ? { ...block, size } : block));

export const removeBlock = (blocks: readonly PanelBlock[], id: string): PanelBlock[] => blocks.filter((block) => block.id !== id);

export const isPinned = (block: PanelBlock): boolean => block.config?.pinned === true;

/** A pinned block is one the person keeps: the mark is in the recipe an agent reads. */
export function togglePin(blocks: readonly PanelBlock[], id: string): PanelBlock[] {
  return blocks.map((block) => {
    if (block.id !== id) return block;
    const { pinned, ...config } = block.config ?? {};
    return { ...block, config: pinned === true ? config : { ...config, pinned: true } };
  });
}

export function addBlock(blocks: readonly PanelBlock[], type: BlockType, size: PanelBlockSize): PanelBlock[] {
  const taken = new Set(blocks.map((block) => block.id));
  let id: string = type;
  for (let n = 2; taken.has(id); n++) id = `${type}-${n}`;
  return [...blocks, { id, type, size }];
}

/** What the server keeps of a view. */
export const VIEW_LIMITS = { blocks: 24, title: 80, config: 4 * 1024, html: 200 * 1024 } as const;

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** The server takes a second view of the same place and title as a change of the first. */
export function freeTitle(base: string, views: readonly PanelView[]): string {
  const taken = new Set(views.filter((view) => !view.slot).map((view) => view.title));
  let title = base;
  for (let n = 2; taken.has(title); n++) title = `${base} ${n}`;
  return title;
}

export interface Recipe {
  title: string;
  blocks?: PanelBlock[];
  html?: string;
}

export function recipeOf(view: { title: string; kind: PanelView["kind"]; blocks: readonly PanelBlock[]; html: string | null }): string {
  const recipe: Recipe = view.kind === "page" ? { title: view.title, html: view.html ?? "" } : { title: view.title, blocks: [...view.blocks] };
  return JSON.stringify(recipe, null, 2);
}

export type RecipeError =
  | { key: "syntax"; detail: string }
  | { key: "shape" | "title" | "title_long" | "blocks" | "over_limit" | "html" | "html_big" }
  | { key: "block_type" | "block_size" | "block_config" | "block_config_big" | "block_id"; at: number };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Reads a recipe a person typed. An unknown block name is kept: the panel says it does not know it. */
export function parseRecipe(text: string, kind: PanelView["kind"]): { recipe: Recipe } | { error: RecipeError } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: { key: "syntax", detail: error instanceof Error ? error.message : "" } };
  }
  if (!record(value)) return { error: { key: "shape" } };
  const { title, blocks, html } = value;
  if (typeof title !== "string" || !title.trim()) return { error: { key: "title" } };
  if ([...title].length > VIEW_LIMITS.title) return { error: { key: "title_long" } };
  if (kind === "page") {
    if (typeof html !== "string") return { error: { key: "html" } };
    return bytes(html) > VIEW_LIMITS.html ? { error: { key: "html_big" } } : { recipe: { title, html } };
  }
  if (!Array.isArray(blocks)) return { error: { key: "blocks" } };
  if (blocks.length > VIEW_LIMITS.blocks) return { error: { key: "over_limit" } };
  const read: PanelBlock[] = [];
  const ids = new Set<string>();
  for (const [index, block] of blocks.entries()) {
    const at = index + 1;
    if (!record(block) || typeof block.type !== "string" || !block.type) return { error: { key: "block_type", at } };
    const size = block.size ?? "full";
    if (size !== "half" && size !== "full") return { error: { key: "block_size", at } };
    if (block.config !== undefined && !record(block.config)) return { error: { key: "block_config", at } };
    if (block.config && bytes(JSON.stringify(block.config)) > VIEW_LIMITS.config) return { error: { key: "block_config_big", at } };
    const id = block.id ?? `${block.type}-${at}`;
    if (typeof id !== "string" || !id || ids.has(id)) return { error: { key: "block_id", at } };
    ids.add(id);
    read.push({ id, type: block.type, size, ...(block.config ? { config: block.config } : {}) });
  }
  return { recipe: { title, blocks: read } };
}

/** The agent to name for a change the person has not seen yet. Their own changes are no news. */
export function newsOf(view: PanelView, seen: number | undefined): string | null {
  return view.revision > (seen ?? 0) && view.changed_by_type === "agent" ? view.changed_by_id : null;
}

/** The view that answers a request: one an agent made or changed since. */
export function answerTo(views: readonly PanelView[], before: Readonly<Record<string, number>>): PanelView | null {
  return views.filter((view) => view.changed_by_type === "agent" && view.revision > (before[view.id] ?? 0)).sort(newestFirst)[0] ?? null;
}

/**
 * The main agent: the lead agent of the place's project, else the agent of the
 * place, the quick chat one, the latest talked to.
 */
export function pickMainAgent(
  place: PanelPlace,
  known: {
    agents?: readonly Agent[];
    sessions?: readonly ChatSession[];
    projects?: readonly Project[];
    issue?: Issue;
    chosen: string | null;
  },
): Agent | null {
  const { agents, sessions = [], projects, issue, chosen } = known;
  const byId = (id: string | null | undefined) => agents?.find((agent) => agent.id === id && !agent.archived_at);
  const chat = place.kind === "chat" ? sessions.find((session) => session.id === place.id) : undefined;
  const projectId = place.projectId ?? issue?.project_id ?? chat?.project_id;
  const latest = [...sessions].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return (
    byId(projects?.find((project) => project.id === projectId)?.lead_agent_id) ??
    byId(issue?.assignee_type === "agent" ? issue.assignee_id : null) ??
    byId(chat?.agent_id) ??
    byId(chosen) ??
    latest.map((session) => byId(session.agent_id)).find(Boolean) ??
    null
  );
}
