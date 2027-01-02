// The rules of the window's frame: which mode a page belongs to, where a mode
// starts, what can show beside the center, and what the center shows.

import type { PanelPlace } from "@multica/core/panel";
import type { WindowMode } from "@multica/core/window";
import { paths } from "@multica/core/paths";
import { homeUrl, isHomeUrl } from "@/stores/home-url";
import { splitTabUrl, type WorkspaceTabGroup } from "@/stores/tab-store";

function parse(url: string) {
  const { pathname, suffix } = splitTabUrl(url);
  const [, , page = "", id = ""] = pathname.split("/");
  return { page, id: decodeURIComponent(id), query: new URLSearchParams(suffix.split("#")[0]) };
}

/** The place of a tab, per workspace and project: what each project remembers. */
export const scopeOf = (slug: string, projectId: string | null): string => `${slug}/${projectId ?? ""}`;

/** Null for a page that belongs to no mode, and for every tool. */
export function modeOfUrl(url: string): WindowMode | null {
  if (isHomeUrl(url)) return "home";
  const { page, id, query } = parse(url);
  switch (page) {
    case "inbox":
      // The notifications are read over the work, they are not a place of Pilot.
      return query.get("view") === "inbox" ? null : "pilot";
    case "factory":
    case "workflows":
    case "issues":
    case "compose":
    case "my-issues":
      return "tasks";
    case "projects":
    case "views":
      return id ? "tasks" : null;
    case "chat":
      return "talk";
    case "review":
      return "pilot";
    default:
      return null;
  }
}

/** A list of tasks, not one of them: the side list remembers its own choice there. */
export function isBoard(url: string): boolean {
  const { page, id } = parse(url);
  if (page === "issues") return !id;
  if (page === "my-issues") return true;
  return (page === "projects" || page === "views") && Boolean(id);
}

/** What the side list remembers being open or closed for. */
export type SideKey = WindowMode | "board" | "page";

export const sideKey = (url: string): SideKey => (isBoard(url) ? "board" : (modeOfUrl(url) ?? "page"));

/** The first page of a mode. */
export function modeRoot(mode: WindowMode, slug: string): string {
  const workspace = paths.workspace(slug);
  switch (mode) {
    case "home":
      return homeUrl(slug);
    case "pilot":
      return workspace.inbox();
    case "tasks":
      return `/${slug}/factory`;
    case "talk":
      return workspace.chat();
    case "review":
      return `/${slug}/review`;
  }
}

/** Any non-home tab (tool, task, chat, diffs, inbox, factory) can sit in either pane. */
export function canBeside(url: string): boolean {
  if (!url || isHomeUrl(url)) return false;
  const { page, id } = parse(url);
  if (page === "terminal" || page === "browser") return Boolean(id);
  return page === "file" || page === "diffs" || (page === "issues" && Boolean(id)) || (page === "review" && Boolean(id));
}

/** The tab the center shows once `tabId` has left it. Null: there is no other. */
export function afterBeside(group: Pick<WorkspaceTabGroup, "tabs" | "recentTabIds">, tabId: string): string | null {
  const open = new Set(group.tabs.map((tab) => tab.id));
  const other = (id: string) => id !== tabId && open.has(id);
  return group.recentTabIds.find(other) ?? group.tabs.find((tab) => other(tab.id))?.id ?? null;
}

/**
 * The project a list of tasks is filtered on, null when it shows them all;
 * undefined on a page that is not such a list. The measures and the editor of a
 * workflow are drawn at the same address without listing tasks.
 */
export function filterProjectOf(url: string): string | null | undefined {
  const { page, id, query } = parse(url);
  if ((page !== "factory" && page !== "issues") || id) return undefined;
  const list = query.get("measures") !== "1" && query.get("edit") !== "1";
  return query.get("project") || (list ? null : undefined);
}

/** The issue a page is about, by the reference its address carries. */
export function issueRefOf(url: string): string | null {
  const { page, id } = parse(url);
  return (page === "issues" || page === "review") && id ? id : null;
}

/** What the right panel follows. `issueId` is the resolved form of `issueRefOf`. */
export function placeOf(url: string, projectId: string | null, issueId: string | null): PanelPlace {
  const { page, id, query } = parse(url);
  if (issueRefOf(url)) return { kind: "issue", id: issueId, projectId };
  // No chat there yet: the panel tells about the person's work.
  if (isHomeUrl(url)) return { kind: "overview", id: null, projectId };
  if (page === "chat") return { kind: "chat", id: query.get("session"), projectId };
  if (page === "terminal" && id) return { kind: "terminal", id, projectId };
  if (page === "browser" && id) return { kind: "browser", id, projectId };
  if (page === "file") {
    const root = query.get("root");
    const path = query.get("path");
    return { kind: "file", id: root && path ? `${root}/${path}` : null, projectId };
  }
  return { kind: "overview", id: null, projectId: page === "projects" && id ? id : projectId };
}
