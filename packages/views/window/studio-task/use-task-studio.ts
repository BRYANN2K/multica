"use client";

/** Which studio of its project's pipeline a task is in, if any. */
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { defaultWorkflow, issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useCanonicalIssue } from "@multica/core/issues/canonical-id";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import type { Issue, IssueWorkflow, Project } from "@multica/core/types";

export type TaskStudio =
  | { state: "loading" }
  /** Not in a studio, or the server or the task could not be read: it opens as any task does. */
  | { state: "none" }
  | { state: "studio"; issue: Issue; projectId: string; workflowId: string };

const workflowOf = (issue: Issue, project: Project, workflows: IssueWorkflow[]) =>
  issue.workflow_id ?? project.workflow_id ?? defaultWorkflow(workflows)?.id;

/** The same answer once, for a click that must know where it leads. Null when the task is in no studio. */
export async function readTaskStudio(client: QueryClient, wsId: string, issueId: string): Promise<{ issue: Issue; projectId: string; workflowId: string } | null> {
  const issue = await client.ensureQueryData(issueDetailOptions(wsId, issueId));
  const { projects } = await client.ensureQueryData(projectListOptions(wsId));
  const project = projects.find((candidate) => candidate.id === issue.project_id);
  if (!project?.pipeline_workflow_id) return null;
  const [{ workflows }, pipeline] = await Promise.all([
    client.ensureQueryData(issueWorkflowListOptions(wsId)),
    client.ensureQueryData(projectPipelineOptions(wsId, project.id)),
  ]);
  const workflowId = workflowOf(issue, project, workflows);
  return workflowId && pipeline?.studios.some((studio) => studio.workflow_id === workflowId)
    ? { issue, projectId: project.id, workflowId }
    : null;
}

export function useTaskStudio(routeId: string): TaskStudio {
  const wsId = useWorkspaceId();
  const { issue, notFound, loadFailed } = useCanonicalIssue(wsId, routeId);
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery(projectListOptions(wsId));
  const project = projects.data?.find((candidate) => candidate.id === issue?.project_id);
  const piped = !!project?.pipeline_workflow_id;
  const pipeline = useQuery({ ...projectPipelineOptions(wsId, project?.id ?? ""), enabled: piped });

  if (notFound || loadFailed || projects.isError || workflows.isError) return { state: "none" };
  if (!issue || !projects.data) return { state: "loading" };
  if (!project || !piped) return { state: "none" };
  if (!workflows.data || pipeline.isPending) return { state: "loading" };
  const workflowId = workflowOf(issue, project, workflows.data);
  const inStudio = pipeline.data?.studios.some((studio) => studio.workflow_id === workflowId);
  return inStudio ? { state: "studio", issue, projectId: project.id, workflowId: workflowId! } : { state: "none" };
}
