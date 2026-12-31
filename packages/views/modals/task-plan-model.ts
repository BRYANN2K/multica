import type { IssueWorkflow, IssueWorkflowStep, Project } from "@multica/core/types";

/** Where a value shown in the New task dialog came from, when nobody chose it in the dialog. */
export type Origin =
  | "screen"
  | "chat"
  | "again"
  | "draft"
  | "screen_factory"
  | "column"
  | "default"
  | "last";

export interface TaskScreen {
  projectId?: string;
  factoryId?: string;
}

/**
 * The project and factory on screen, read from the address: the dialog answers
 * the same from every door, without each door having to say it.
 */
export function taskScreen({
  pathname,
  searchParams,
  openProjectId,
  remembered,
  storedLayout,
}: {
  pathname: string;
  searchParams: URLSearchParams;
  openProjectId?: string | null;
  /** The factory the map showed last. */
  remembered?: string;
  storedLayout?: string;
}): TaskScreen {
  const project = pathname.match(/^\/[^/]+\/projects\/([^/]+)(?:\/factory)?$/)?.[1];
  if (project) return { projectId: decodeURIComponent(project) };
  if (/^\/[^/]+\/(factory|issues)$/.test(pathname)) {
    const named = searchParams.get("factory");
    const onMap = (searchParams.get("layout") ?? (searchParams.get("view") ? "board" : (storedLayout ?? "map"))) === "map";
    // Board and list with no factory named show every task: no factory is on screen.
    const factoryId = named === "all" ? undefined : (named ?? (onMap ? remembered : undefined));
    return { projectId: searchParams.get("project") ?? undefined, factoryId };
  }
  return { projectId: openProjectId ?? undefined };
}

export interface ProjectSeed {
  projectId: string | undefined;
  origin: Origin | null;
}

/** Which project the dialog opens on, and why. */
export function projectSeed(
  data: Record<string, unknown> | null | undefined,
  draft: { title: string; description: string; projectId?: string },
  screen: TaskScreen,
): ProjectSeed {
  const source = data?.source;
  const said: Origin = source === "chat" ? "chat" : source === "again" ? "again" : "screen";
  if (data && "project_id" in data) {
    const projectId = (data.project_id as string | null) ?? undefined;
    return { projectId, origin: projectId || source === "again" ? said : null };
  }
  const typed = draft.title.trim() !== "" || draft.description.trim() !== "";
  if (typed && draft.projectId) return { projectId: draft.projectId, origin: "draft" };
  if (screen.projectId) return { projectId: screen.projectId, origin: "screen" };
  // Opened from a factory with no project: the dialog takes one of that factory's and says so.
  if (source === "factory" && data && "workflow_id" in data) return { projectId: undefined, origin: null };
  return { projectId: draft.projectId, origin: draft.projectId ? "draft" : null };
}

/** The projects whose tasks go through a factory. */
export function factoryProjects(workflow: IssueWorkflow, projects: readonly Project[]): Project[] {
  return projects.filter((p) => !p.archived_at && (p.workflow_id ? p.workflow_id === workflow.id : workflow.is_default));
}

export type Starter =
  | { kind: "agent" | "squad"; id: string; byFactory: boolean }
  | { kind: "member"; id: string; byFactory: boolean }
  | { kind: "parked"; assignee: { type: string; id: string } | null }
  | { kind: "nobody" }
  /** An agent is assigned and the server says whether a run starts. */
  | { kind: "ask_server"; type: "agent" | "squad"; id: string };

/**
 * Who starts once the task is created, as the server decides it: a named
 * assignee wins, otherwise the factory step hands a project's task over.
 */
export function starter({
  assigneeType,
  assigneeId,
  step,
  project,
  userId,
  parked,
}: {
  assigneeType?: string;
  assigneeId?: string;
  /** The step of the project's factory the task starts at; none without a project. */
  step: IssueWorkflowStep | undefined;
  project: Pick<Project, "lead_type" | "lead_id"> | null | undefined;
  userId?: string;
  parked: boolean;
}): Starter {
  if (assigneeType && assigneeId) {
    if (assigneeType === "member") return { kind: "member", id: assigneeId, byFactory: false };
    if (parked) return { kind: "parked", assignee: { type: assigneeType, id: assigneeId } };
    return { kind: "ask_server", type: assigneeType as "agent" | "squad", id: assigneeId };
  }
  const to = handedTo(step, project, userId);
  if (parked) return { kind: "parked", assignee: to };
  if (!to) return { kind: "nobody" };
  return { kind: to.type, id: to.id, byFactory: true };
}

/** Who the step hands a new task to, with no assignee named. */
export function handedTo(
  step: IssueWorkflowStep | undefined,
  project: Pick<Project, "lead_type" | "lead_id"> | null | undefined,
  userId: string | undefined,
): { type: "agent" | "squad" | "member"; id: string } | null {
  if (!step) return null;
  const { type, id } = step.handler;
  if ((type === "agent" || type === "squad" || type === "member") && id) return { type, id };
  if (type === "project_lead" && project?.lead_type && project.lead_id) {
    return { type: project.lead_type, id: project.lead_id };
  }
  if (type === "creator" && userId) return { type: "member", id: userId };
  return null;
}
