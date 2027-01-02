// The addresses of a studio. A task in hand has its own, `/issues/{KEY}`; the
// studio alone and its map are the factory page of the project.

import { issueRouteRef, type WorkspacePaths } from "@multica/core/paths";

/** The parameters that say which part of the factory is asked for: with one of them the page is the factory's. */
const FACTORY_PARAMS = ["studio", "view", "layout", "task", "step", "measures", "edit", "new", "show"];
const PAGE = "page";

/** The studio with no task named: it opens one itself. */
export const studioHref = (paths: WorkspacePaths, projectId: string, workflowId: string): string =>
  `${paths.projectFactory(projectId)}?${new URLSearchParams({ factory: workflowId })}`;

const START = "start";

/** Where a task of the studio begins, from one of its starting points when that is known. */
export const startHref = (paths: WorkspacePaths, projectId: string, workflowId: string, key?: string): string =>
  `${studioHref(paths, projectId, workflowId)}&${new URLSearchParams({ [START]: key ?? "1" })}`;

/** The starting point an address asks for: a key, null for the choice of one, undefined when it asks for none. */
export const startOf = (params: URLSearchParams): string | null | undefined => {
  const key = params.get(START);
  return key === null ? undefined : key === "1" ? null : key;
};

/** The map of the studio, and the task to come back to. */
export const mapHref = (paths: WorkspacePaths, projectId: string, workflowId: string, hand?: string): string =>
  `${paths.projectFactory(projectId)}?${new URLSearchParams({ factory: workflowId, studio: "map", ...(hand ? { hand } : {}) })}`;

/** A task by the key an address carries. */
export const taskHref = (paths: WorkspacePaths, key: string): string => paths.issueDetail(issueRouteRef({ id: key, identifier: key }));

/** The task's page as it is outside a studio, with everything a task has. */
export const taskPageHref = (paths: WorkspacePaths, identifier: string): string => `${taskHref(paths, identifier)}?${PAGE}=task`;

export const asksTaskPage = (params: URLSearchParams): boolean => params.get(PAGE) === "task";
/** The project whose pipeline an address of the factory asks for, when it asks for nothing else of it. */
export const pipelineOf = (params: URLSearchParams): string | null =>
  asksFactory(params) || params.has("factory") ? null : params.get("project");
/** The studio's own map, and nothing else of the factory: what the map itself opens stays on it. */
export const asksOwnMap = (params: URLSearchParams): boolean =>
  params.get("studio") === "map" && !["view", "layout", "task", "measures", "edit", "new"].some((param) => params.has(param));
export const asksFactory = (params: URLSearchParams): boolean => FACTORY_PARAMS.some((param) => params.has(param));
