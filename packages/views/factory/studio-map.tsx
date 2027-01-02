"use client";

/**
 * The map of a studio as the studio itself shows it: its workflow's name and
 * what can be done over the map, and nothing of the factory page around it.
 */

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { openCreateIssueWithPreference } from "@multica/core/issues/stores/create-mode-store";
import { useIsGuest } from "@multica/core/permissions";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Pencil, Plus } from "@multica/ui/icons";
import { PrepareVersionButton, useVersionStudio } from "../delivery/version/version-facts";
import { auditPoint, usePipelineStudios } from "../dossier/use-studio";
import { useT } from "../i18n";
import { StudioTaskHeader } from "../window/studio-task/header";
import { ViewFailed, ViewLoading } from "../window/task-view/shell";
import { useWorkflowPermissions } from "../workflows/permissions";
import { DraftNotice } from "./draft-notice";
import { MapScreen } from "./map-screen";
import { StartingGlyph } from "./starting-glyph";

export interface StudioMapProps {
  projectId: string;
  workflowId: string;
  /** Stands first in the header: the way back to the task in hand. */
  lead: ReactNode;
  /** A new task in a studio, by one of its starting points when that is known. */
  onStart: (workflowId: string, startKey?: string) => void;
  onEdit: () => void;
  onTask: (identifier: string) => void;
}

export function StudioMap({ projectId, workflowId, lead, onStart, onEdit, onTask }: StudioMapProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery(projectListOptions(wsId));
  const list = (workflows.data ?? []) as FactoryWorkflow[];
  const workflow = list.find((w) => w.id === workflowId);
  const { canEditWorkflow } = useWorkflowPermissions(projects.data?.find((p) => p.id === projectId), workflow);
  const { canPrepare } = useVersionStudio(projectId, workflowId);
  const { raw } = usePipelineStudios(projectId);
  const audit = auditPoint(workflow);
  // Work begins in this studio when it says how, else in the first one of the pipeline.
  const begins = (id: string | undefined) => !!list.find((w) => w.id === id)?.starting_points?.some((p) => !p.audit);
  const startIn = begins(workflowId) ? workflowId : raw.find((studio) => begins(studio.workflow_id))?.workflow_id;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <StudioTaskHeader
        switcher={lead}
        title={workflow?.name}
        named
        actions={
          guest || !workflow ? null : (
            <>
              {audit && (
                <Button variant="ghost" size="sm" className="max-w-56 min-w-0" title={audit.name} onClick={() => onStart(workflowId, audit.key)}>
                  <StartingGlyph point={{ icon: audit.icon }} className="text-current" />
                  <span dir="auto" className="truncate">{audit.name}</span>
                </Button>
              )}
              {canEditWorkflow && (
                <Button variant="ghost" size="sm" onClick={onEdit}>
                  <Pencil aria-hidden />
                  {t(($) => $.header.edit_short)}
                </Button>
              )}
              {canPrepare ? (
                <PrepareVersionButton projectId={projectId} workflowId={workflowId} />
              ) : (
                // Where no studio says how work begins, the window that creates any task does.
                <Button size="sm" onClick={() => (startIn ? onStart(startIn) : openCreateIssueWithPreference({ project_id: projectId, workflow_id: workflowId }))}>
                  <Plus aria-hidden />
                  {t(($) => $.header.new_task)}
                </Button>
              )}
            </>
          )
        }
      />
      {workflow?.draft && canEditWorkflow && !guest && <DraftNotice onReview={onEdit} />}
      {workflow ? (
        <MapScreen key={workflow.id} workflow={workflow} projectId={projectId} plain onTask={onTask} />
      ) : workflows.isPending ? (
        <ViewLoading />
      ) : (
        <ViewFailed onRetry={() => void workflows.refetch()} />
      )}
    </div>
  );
}
