"use client";

import { Check, Workflow } from "@multica/ui/icons";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { hasStudios, useIssueWorkflows, useSetProjectPipeline } from "@multica/core/issue-workflows";
import type { Project } from "@multica/core/types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { useT } from "../i18n";
import { useWorkflowPermissions } from "./permissions";

/**
 * The project's pipeline: a workflow whose steps name other workflows, each a
 * studio of the project. Choosing one moves no task.
 */
export function ProjectPipelineControl({ project }: { project: Project }) {
  const { t } = useT("issues");
  const wsId = useWorkspaceId();
  const { workflows } = useIssueWorkflows(wsId);
  const { canManageProject } = useWorkflowPermissions(project);
  const setPipeline = useSetProjectPipeline();
  const current = workflows.find((w) => w.id === project.pipeline_workflow_id);
  const candidates = workflows.filter(hasStudios);
  const name = current?.name ?? t(($) => $.workflows.pipeline.none);

  const choose = (workflowId: string | null) => {
    if (workflowId === (project.pipeline_workflow_id ?? null)) return;
    setPipeline.mutateAsync({ projectId: project.id, workflowId }).catch((err: unknown) => {
      toast.error(clientErrorMessage(err) ?? t(($) => $.workflows.pipeline.error));
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!canManageProject || setPipeline.isPending}
        aria-label={`${t(($) => $.workflows.pipeline.label)}: ${name}`}
        title={name}
        className="-ml-1 inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-caption transition-colors hover:bg-accent disabled:pointer-events-none"
      >
        <Workflow aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className={current ? "min-w-0 truncate font-medium" : "min-w-0 truncate text-muted-foreground"}>{name}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem onClick={() => choose(null)}>
          <span className="min-w-0 flex-1 truncate">{t(($) => $.workflows.pipeline.none)}</span>
          {!current && <Check aria-hidden className="size-3.5 shrink-0" />}
        </DropdownMenuItem>
        {candidates.map((workflow) => (
          <DropdownMenuItem key={workflow.id} onClick={() => choose(workflow.id)}>
            <span className="min-w-0 flex-1 truncate">{workflow.name}</span>
            {workflow.id === current?.id && <Check aria-hidden className="size-3.5 shrink-0" />}
          </DropdownMenuItem>
        ))}
        {candidates.length === 0 && (
          <p className="px-2 py-1.5 text-caption text-muted-foreground">{t(($) => $.workflows.pipeline.empty)}</p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
