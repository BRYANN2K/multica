"use client";

/** What of passing on a task offers, from its project's pipeline and the server. */

import { useQuery } from "@tanstack/react-query";
import { paletteColor } from "@multica/core/appearance";
import { issueLinksOptions } from "@multica/core/delivery/queries";
import { studioAfter } from "@multica/core/design-canvas";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { defaultWorkflow, issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useIsGuest } from "@multica/core/permissions";
import { projectListOptions } from "@multica/core/projects/queries";
import type { Issue, IssueWorkflow } from "@multica/core/types";

export interface PassStudio {
  workflowId: string;
  /** The pipeline step that names it. */
  stepKey: string;
  name: string;
  icon: string | null;
  color: string | undefined;
}

export function usePassing(issue: Issue | undefined) {
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const projectId = issue?.project_id ?? "";
  const pipeline = useQuery({ ...projectPipelineOptions(wsId, projectId), enabled: !!projectId });
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery({ ...projectListOptions(wsId), enabled: !!projectId });
  const links = useQuery({ ...issueLinksOptions(wsId, issue?.id ?? ""), enabled: !!issue && !guest });

  const workflowId =
    issue?.workflow_id ?? projects.data?.find((p) => p.id === projectId)?.workflow_id ?? defaultWorkflow(workflows.data)?.id ?? null;
  // Two steps of a pipeline may name one studio: it is one place to go.
  const studios: PassStudio[] = [
    ...new Map(
      (pipeline.data?.studios ?? []).map((s) => [
        s.workflow_id,
        { workflowId: s.workflow_id, stepKey: s.step_key, name: s.name || s.workflow_name, icon: s.icon || null, color: paletteColor(s.color) || undefined },
      ]),
    ).values(),
  ];
  const others = studios.filter((s) => s.workflowId !== workflowId);
  const next = studioAfter(pipeline.data?.studios, workflowId);
  // Where the task is in the pipeline; outside it, every studio is still ahead.
  const at = studios.findIndex((s) => s.workflowId === workflowId);
  const workflow: IssueWorkflow | null = workflows.data?.find((w) => w.id === workflowId) ?? null;
  const supported = !!links.data?.supported;
  const cameFrom = (links.data?.came_from ?? []).filter((l) => l.kind === "passed" || l.kind === "finding");
  const able = !!issue && !guest && supported;
  return {
    /** Nothing said yet. */
    pending: !issue || (!guest && (links.isPending || (!!projectId && (pipeline.isPending || workflows.isPending || projects.isPending)))),
    guest,
    supported,
    failed: links.isError || pipeline.isError,
    refetch: () => {
      void links.refetch();
      void pipeline.refetch();
    },
    links: links.data,
    workflow,
    workflows: workflows.data ?? [],
    studios: others,
    /** Where the pipeline takes it from here. */
    next: others.find((s) => s.workflowId === next?.workflow_id),
    canPass: able && !!projectId && others.length > 0,
    /** A studio comes after this one: finishing here means passing the task on. */
    goesOn: able && !!projectId && studios.length > at + 1,
    canAskBack: able && cameFrom.length > 0,
  };
}
