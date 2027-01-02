import type { Issue, IssueWorkflow, Project } from "../types";
import type { FactoryStep, FactoryWorkflow } from "../types/factory";
import { taskWorkflow } from "./tracks";

/** The part of a workflow that says what its steps are called. */
export type NamedSteps = { steps: readonly Pick<FactoryStep, "status_key" | "name" | "icon">[] } | null | undefined;

/**
 * What a step is called and drawn with inside its workflow: its own name and
 * icon, else those of its status. Lists outside a workflow show the status.
 */
export function stepLook<T extends { name: string; icon?: string | null }>(workflow: NamedSteps, key: string, status: T): T {
  const step = workflow?.steps.find((s) => s.status_key === key);
  if (!step?.name && !step?.icon) return status;
  return { ...status, name: step.name || status.name, icon: step.icon || status.icon };
}

export const stepName = (workflow: NamedSteps, key: string, status: string): string =>
  stepLook(workflow, key, { name: status }).name;

/**
 * The workflow whose names a task's steps take; null while it is not known, so
 * that the default workflow's names never stand in for it.
 */
export function namingWorkflow(
  workflows: readonly (FactoryWorkflow | IssueWorkflow)[] | undefined,
  projects: readonly Pick<Project, "id" | "workflow_id">[] | undefined,
  issue: Pick<Issue, "workflow_id" | "project_id">,
): FactoryWorkflow | null {
  const project = issue.project_id ? projects?.find((p) => p.id === issue.project_id) : null;
  if (!issue.workflow_id && project === undefined) return null;
  return taskWorkflow(workflows as readonly FactoryWorkflow[] | undefined, project, issue);
}
