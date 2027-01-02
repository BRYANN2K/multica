// The addresses of a studio. A task in hand has its own, `/issues/{KEY}`; the
// studio alone and its map are the factory page of the project.

import { issueRouteRef, type WorkspacePaths } from "@multica/core/paths";

/** The parameters that say which part of the factory is asked for: with one of them the page is the factory's. */
const FACTORY_PARAMS = ["studio", "view", "layout", "task", "step", "measures", "edit", "new"];
const PAGE = "page";

/** The studio with no task named: it opens one itself. */
export const studioHref = (paths: WorkspacePaths, projectId: string, workflowId: string): string =>
  `${paths.projectFactory(projectId)}?${new URLSearchParams({ factory: workflowId })}`;

/** The map of the studio, and the task to come back to. */
export const mapHref = (paths: WorkspacePaths, projectId: string, workflowId: string, hand?: string): string =>
  `${paths.projectFactory(projectId)}?${new URLSearchParams({ factory: workflowId, studio: "map", ...(hand ? { hand } : {}) })}`;

/** A task by the key an address carries. */
export const taskHref = (paths: WorkspacePaths, key: string): string => paths.issueDetail(issueRouteRef({ id: key, identifier: key }));

/** The task's page as it is outside a studio, with everything a task has. */
export const taskPageHref = (paths: WorkspacePaths, identifier: string): string => `${taskHref(paths, identifier)}?${PAGE}=task`;

export const asksTaskPage = (params: URLSearchParams): boolean => params.get(PAGE) === "task";
export const asksFactory = (params: URLSearchParams): boolean => FACTORY_PARAMS.some((param) => params.has(param));
