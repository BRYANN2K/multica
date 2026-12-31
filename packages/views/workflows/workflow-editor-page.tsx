"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { factoryDraftKey, useFactoryUiStore } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import {
  issueWorkflowKeys,
  useDeleteIssueWorkflow,
  useIssueWorkflowPresence,
  useIssueWorkflows,
} from "@multica/core/issue-workflows";
import { useCurrentWorkspace } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow, IssueWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ChevronRight } from "@multica/ui/icons";
import { useTemplateDraft } from "../factory/create-factory";
import { draftOf, emptyDraft, type Draft } from "../factory/draft";
import { FactoryEditor } from "../factory/factory-editor";
import { useFactoryLive } from "../factory/use-factory";
import { useT } from "../i18n";
import type { WorkflowTemplateId } from "./templates";

/**
 * The editor of one workflow in Settings (MUL-7420): the factory map in edit
 * mode, under the settings breadcrumb.
 *
 * `workflowId` is null for a new workflow; `seed` pre-fills one (duplicate).
 */
export function WorkflowEditorPage({
  workflowId,
  seed,
  template,
  canEdit,
  canDuplicate = canEdit,
  canCreateStatus = canEdit,
  onBack,
  onGone,
  onOpen,
}: {
  workflowId: string | null;
  seed: IssueWorkflow | null;
  /** Pre-fills a new workflow from a template. */
  template?: WorkflowTemplateId | null;
  canEdit: boolean;
  /** Duplicating creates a workflow, which any member may do. */
  canDuplicate?: boolean;
  /**
   * Whether saving may add statuses to the workspace catalog: statuses are
   * shared by every board, so only admins create them (MUL-8120).
   */
  canCreateStatus?: boolean;
  onBack: () => void;
  /** Leaves a workflow that no longer exists, without keeping its address in history. */
  onGone: () => void;
  /** Navigates to another workflow's editor (after create, or to a duplicate). */
  onOpen: (target: { id: string } | { duplicateOf: string }) => void;
}) {
  const { t } = useT("issues");
  const wsId = useWorkspaceId();
  const { workflows } = useIssueWorkflows(wsId);
  const queryClient = useQueryClient();
  const presence = useIssueWorkflowPresence(wsId, workflowId);
  const deleteWorkflow = useDeleteIssueWorkflow();
  const fromTemplate = useTemplateDraft();
  // Read so the editor opens with projects known, for "used by".
  useQuery(projectListOptions(wsId));
  const saved = workflowId ? ((workflows.find((w) => w.id === workflowId) as FactoryWorkflow | undefined) ?? null) : null;
  const storageId = workflowId ?? (seed ? `new:copy:${seed.id}` : template ? `new:template:${template}` : "new:settings");
  const [start] = useState<Draft>(() => {
    if (seed) return { ...draftOf(seed as FactoryWorkflow), name: t(($) => $.workflows.editor.copy_name, { name: seed.name }) };
    if (template) return fromTemplate(template);
    return emptyDraft();
  });

  const notFound = t(($) => $.workflows.editor.not_found);
  const onGoneRef = useRef(onGone);
  const mountedRef = useRef(true);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    onGoneRef.current = onGone;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // Deleted elsewhere, or a saved tab reopened a workflow deleted since. While
  // this page deletes it, `remove` leaves; if that fails, this decides again.
  useEffect(() => {
    if (presence !== "gone" || deleting) return;
    toast.info(notFound, { id: `workflow-gone:${workflowId}` });
    onGoneRef.current();
  }, [presence, deleting, workflowId, notFound]);

  const remove = async () => {
    if (!workflowId) return;
    setDeleting(true);
    try {
      await deleteWorkflow.mutateAsync(workflowId);
      useFactoryUiStore.getState().setDraft(factoryDraftKey(wsId, workflowId), null);
      toast.success(t(($) => $.workflows.settings.deleted));
      // On desktop the user may have switched tabs meanwhile, and leaving
      // would navigate the tab they are on now.
      if (mountedRef.current) onGoneRef.current();
    } catch (err) {
      setDeleting(false);
      toast.error(clientErrorMessage(err) ?? t(($) => $.workflows.settings.delete_error));
    }
  };

  if (presence === "checking" || presence === "gone" || (workflowId && !saved && presence === "present")) {
    return (
      <div className="space-y-4">
        <Breadcrumb onBack={onGone} current="" />
        <Spinner className="size-4" />
      </div>
    );
  }
  if (presence === "unverified") {
    // The list page stays mounted under the editor, so a list that failed to
    // load is not fetched again just by going back to it.
    const leave = () => {
      void queryClient.invalidateQueries({ queryKey: issueWorkflowKeys.list(wsId) });
      onGone();
    };
    return (
      <div className="space-y-4">
        <Breadcrumb onBack={leave} current="" />
        <p className="text-body text-muted-foreground">{t(($) => $.workflows.editor.load_failed)}</p>
        <Button variant="outline" size="sm" onClick={leave}>
          {t(($) => $.workflows.editor.back_to_list)}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-10rem)] min-h-128 flex-col gap-3">
      <Breadcrumb onBack={onBack} current={saved?.name ?? (start.name || t(($) => $.workflows.editor.create_title))} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-surface-border bg-background">
        <Editor
          key={storageId}
          workflow={saved}
          seed={start}
          storageId={storageId}
          canEdit={canEdit}
          canDuplicate={canDuplicate}
          canCreateStatus={canCreateStatus}
          onCreated={(id) => onOpen({ id })}
          onDuplicate={workflowId ? () => onOpen({ duplicateOf: workflowId }) : undefined}
          onDelete={workflowId ? () => void remove() : undefined}
        />
      </div>
    </div>
  );
}

function Editor(props: Omit<React.ComponentProps<typeof FactoryEditor>, "live">) {
  return props.workflow ? <SavedEditor {...props} workflow={props.workflow} /> : <FactoryEditor {...props} />;
}

/** A saved workflow also shows how many tasks sit on each step. */
function SavedEditor(props: Omit<React.ComponentProps<typeof FactoryEditor>, "live" | "workflow"> & { workflow: FactoryWorkflow }) {
  const live = useFactoryLive(props.workflow, {});
  return <FactoryEditor {...props} live={live.data} />;
}

function Breadcrumb({ onBack, current }: { onBack: () => void; current: string }) {
  const { t } = useT("issues");
  const workspace = useCurrentWorkspace();
  return (
    <nav className="flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
      {workspace?.name && (
        <>
          <span className="truncate">{workspace.name}</span>
          <ChevronRight aria-hidden className="size-3" />
        </>
      )}
      <button type="button" onClick={onBack} className="hover:text-foreground transition-colors">
        {t(($) => $.workflows.settings.title)}
      </button>
      {current && (
        <>
          <ChevronRight aria-hidden className="size-3" />
          <span className="truncate text-foreground">{current}</span>
        </>
      )}
    </nav>
  );
}
