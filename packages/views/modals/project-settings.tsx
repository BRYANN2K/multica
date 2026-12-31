"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { onlineManager, useIsMutating, useQuery } from "@tanstack/react-query";
import { useStore } from "zustand";
import { toast } from "sonner";
import { ApiError, clientErrorMessage } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { isProjectWorkbenchEnabled } from "@multica/core/feature-flags";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { useSetProjectSubscription, useUpdateProject } from "@multica/core/projects";
import { projectDetailOptions, projectListOptions, projectSubscriptionOptions } from "@multica/core/projects/queries";
import type { Project, ProjectStatus, UpdateProjectRequest } from "@multica/core/types";
import { memberListOptions, workspaceListOptions } from "@multica/core/workspace/queries";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@multica/ui/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@multica/ui/components/ui/dropdown-menu";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Archive, Bell, Check, CircleAlert, CloudOff, MessageSquare, X } from "@multica/ui/icons";
import { useDialogReturnFocus } from "../common/use-dialog-return-focus";
import { useT } from "../i18n";
import { ObjectSection } from "../layout/object-page";
import { useNavigation } from "../navigation";
import { ProjectActivityFeed } from "../projects/components/project-activity";
import { ArchivedProjectNotice, useArchiveProjects, useOfferArchiveOnComplete } from "../projects/components/project-archive";
import { ProjectContext, useContextDraft } from "../projects/components/project-context";
import { ProjectIcon } from "../projects/components/project-icon";
import { ProjectIdentity } from "../projects/components/project-identity";
import { ProjectPropertiesPanel } from "../projects/components/project-properties";
import { ProjectResourcesSection } from "../projects/components/project-resources-section";
import { ProjectLeadChooser } from "../projects/components/project-workbench-lead-picker";
import { ProjectMenu } from "../projects/components/project-row-actions";
import { ProjectWorkflowSheet } from "../workflows/project-workflow-sheet";

export interface ProjectSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onOpenChangeComplete: (open: boolean) => void;
  data: Record<string, unknown> | null;
}

/** What a project holds beside its tasks. Opened with { project_id }. */
export function ProjectSettingsDialog({ open, onClose, onOpenChangeComplete, data }: ProjectSettingsDialogProps) {
  const projectId = typeof data?.project_id === "string" ? data.project_id : "";
  const finalFocus = useDialogReturnFocus(open);
  // Focus starts on the dialog itself: the first control is the icon, whose hint would cover the name.
  const panel = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent
        ref={panel}
        initialFocus={panel}
        finalFocus={finalFocus}
        showCloseButton={false}
        className="flex h-[min(46rem,calc(100%-2rem))] flex-col gap-0 overflow-hidden p-0 !w-full !max-w-[calc(100%-2rem)] lg:!max-w-4xl"
      >
        <Body projectId={projectId} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  const { t } = useT("modals");
  return (
    <Button variant="ghost" size="icon-sm" aria-label={t(($) => $.project_settings.close)} onClick={onClose}>
      <X aria-hidden />
    </Button>
  );
}

function Body({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useT("modals");
  const wsId = useWorkspaceId();
  const router = useNavigation();
  const query = useQuery({ ...projectDetailOptions(wsId, projectId), enabled: !!projectId });
  const { data: list } = useQuery(projectListOptions(wsId));
  // The list already holds the project, so the dialog is drawn at once.
  const project = query.data ?? (query.isError ? undefined : list?.find((p) => p.id === projectId));

  // Following a link from here, or deleting the project, closes the dialog.
  const openedAt = useRef(router.pathname);
  useEffect(() => {
    if (router.pathname !== openedAt.current) onClose();
  }, [router.pathname, onClose]);
  const listed = !!list?.some((p) => p.id === projectId);
  const wasListed = useRef(false);
  useEffect(() => {
    if (listed) wasListed.current = true;
    else if (list && wasListed.current) onClose();
  }, [list, listed, onClose]);

  if (!project) {
    const gone =
      !projectId || (query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 403));
    return (
      <>
        <header className="flex items-center gap-2 border-b border-border px-5 py-3">
          <DialogTitle className="flex-1 text-body font-medium">{t(($) => $.project_settings.title)}</DialogTitle>
          <CloseButton onClose={onClose} />
        </header>
        {gone || query.isError ? (
          <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-body text-muted-foreground">
              {gone ? t(($) => $.project_settings.gone) : t(($) => $.project_settings.load_failed)}
            </p>
            {!gone && (
              <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
                {t(($) => $.project_settings.retry)}
              </Button>
            )}
          </div>
        ) : (
          <div role="status" aria-busy className="flex flex-1 flex-col gap-3 p-5">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}
      </>
    );
  }

  return <Settings key={project.id} project={project} onClose={onClose} />;
}

function Settings({ project, onClose }: { project: Project; onClose: () => void }) {
  const { t } = useT("modals");
  const { t: tProjects } = useT("projects");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const { data: members = [] } = useQuery(memberListOptions(wsId));
  const guest = members.find((m) => m.user_id === userId)?.role === "guest";
  const archived = !!project.archived_at;
  const readOnly = guest || archived;

  const update = useUpdateProject(project.id);
  const save = (change: UpdateProjectRequest) => {
    update.mutateAsync({ id: project.id, ...change }).catch((error: unknown) => {
      toast.error(clientErrorMessage(error) ?? t(($) => $.project_settings.save_failed), {
        action: { label: t(($) => $.project_settings.retry), onClick: () => save(change) },
      });
    });
  };
  const offerArchive = useOfferArchiveOnComplete();
  const changeStatus = (status: ProjectStatus) => {
    save({ status });
    offerArchive(project, status);
  };

  const writer = useContextDraft(wsId, project.id);
  const contextStatus = useStore(writer.draft, (s) => s.status);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const { requestArchive, dialog: archiveDialog } = useArchiveProjects();

  const { data: subscribed = false } = useQuery(projectSubscriptionOptions(wsId, project.id));
  const subscribe = useSetProjectSubscription();

  return (
    <>
      <header className="flex shrink-0 items-start gap-2 border-b border-border px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-h-5 flex-wrap items-center gap-x-3">
            <DialogTitle className="text-micro font-medium text-muted-foreground">
              {t(($) => $.project_settings.title)}
            </DialogTitle>
            {!readOnly && <SaveState contextStatus={contextStatus} failed={update.isError} />}
          </div>
          {readOnly ? (
            <p className="flex min-w-0 items-center gap-2 text-title font-semibold">
              <ProjectIcon project={project} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{project.title}</span>
            </p>
          ) : (
            <ProjectIdentity project={project} onUpdate={save} />
          )}
        </div>
        <ProjectMenu
          project={project}
          inSettings
          leading={
            <>
              <DropdownMenuItem
                disabled={subscribe.isPending}
                onClick={() => subscribe.mutate({ id: project.id, subscribed: !subscribed })}
              >
                <Bell className="size-3.5" />
                {subscribed ? tProjects(($) => $.detail.unsubscribe_action) : tProjects(($) => $.detail.subscribe_action)}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          }
        />
        <CloseButton onClose={onClose} />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-x-6 gap-y-5 p-5 md:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-5 max-md:order-2">
            {archived && <ArchivedProjectNotice project={project} readOnly={guest} />}
            <section className="space-y-2">
              <h2 className="text-body font-medium">{t(($) => $.project_settings.context)}</h2>
              <p className="text-caption text-muted-foreground">{t(($) => $.project_settings.context_hint)}</p>
              <ProjectContext project={project} writer={writer} readOnly={readOnly} />
            </section>
            <ProjectResourcesSection projectId={project.id} readOnly={readOnly} />
            <ObjectSection collapsible defaultOpen={false} title={t(($) => $.project_settings.activity)}>
              <ProjectActivityFeed projectId={project.id} />
            </ObjectSection>
          </div>

          <div className="min-w-0 space-y-4 max-md:order-1 [&_.w-20]:w-26">
            <Discussion project={project} guest={guest} onClose={onClose} />
            <ProjectPropertiesPanel
              project={project}
              onUpdate={save}
              onStatusChange={changeStatus}
              onOpenWorkflow={() => setWorkflowOpen(true)}
              readOnly={readOnly}
              guestNote={guest}
            />
            {/* Once archived, the notice above restores it. */}
            {!readOnly && (
              <section className="space-y-1.5 border-t border-border/60 pt-3">
                <Button variant="outline" size="sm" onClick={() => requestArchive([project])}>
                  <Archive aria-hidden />
                  {tProjects(($) => $.detail.archive_action)}
                </Button>
                <p className="text-micro text-muted-foreground">{t(($) => $.project_settings.archive_hint)}</p>
              </section>
            )}
          </div>
        </div>
      </div>
      <ProjectWorkflowSheet open={workflowOpen} onOpenChange={setWorkflowOpen} project={project} />
      {archiveDialog}
    </>
  );
}

/** Says that what was changed is kept, or why it is not yet. */
function SaveState({ contextStatus, failed }: { contextStatus: string; failed: boolean }) {
  const { t } = useT("modals");
  const online = useSyncExternalStore(
    (listener) => onlineManager.subscribe(listener),
    () => onlineManager.isOnline(),
    () => true,
  );
  // Every section of this dialog writes on its own; the dialog is modal, so what is in flight is theirs.
  const busy = useIsMutating() > 0 || contextStatus === "saving";
  const [wrote, setWrote] = useState(false);
  if (busy && !wrote) setWrote(true);
  const broken = failed || contextStatus === "error" || contextStatus === "conflict";
  const label = !online
    ? t(($) => $.project_settings.offline)
    : busy
      ? t(($) => $.project_settings.saving)
      : broken
        ? t(($) => $.project_settings.not_saved)
        : wrote
          ? t(($) => $.project_settings.saved)
          : t(($) => $.project_settings.idle);
  const Mark = !online ? CloudOff : broken && !busy ? CircleAlert : wrote && !busy ? Check : null;
  return (
    <p
      role="status"
      data-testid="project-save-state"
      className="flex min-w-0 items-center gap-1 text-micro text-muted-foreground max-sm:sr-only"
    >
      {Mark && <Mark aria-hidden className="size-3.5" />}
      {label}
    </p>
  );
}

/** The project's own conversation with its lead agent, history included. */
function Discussion({ project, guest, onClose }: { project: Project; guest: boolean; onClose: () => void }) {
  const { t } = useT("modals");
  const wsId = useWorkspaceId();
  const router = useNavigation();
  const paths = useWorkspacePaths();
  const userId = useAuthStore((s) => s.user?.id);
  const { data: workspaces = [] } = useQuery(workspaceListOptions());
  const { getActorName } = useActorName();
  const enabled = isProjectWorkbenchEnabled(workspaces.find((w) => w.id === wsId));
  const [choosing, setChoosing] = useState(false);
  const start = useUpdateProject(project.id);
  // Choosing who leads starts the discussion: it then reads in Chat like any other.
  const startWith = (agentId: string) => {
    if (start.isPending) return;
    start.mutateAsync({ id: project.id, lead_agent_id: agentId, trigger_lead_kickoff: true }).then(
      (updated) => {
        onClose();
        const session = updated?.chat_session_id;
        router.push(session ? paths.chatSession(session) : `${paths.projectDetail(project.id)}?tab=chat`);
      },
      (error: unknown) => toast.error(clientErrorMessage(error) ?? t(($) => $.project_settings.save_failed)),
    );
  };
  const started = !!project.lead_agent_id && !!project.chat_session_id;
  const mine = !project.chat_session_owner_id || project.chat_session_owner_id === userId;
  if (!enabled || guest || !mine || (!started && project.archived_at)) return null;

  return (
    <section className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
      <MessageSquare aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-32 flex-1">
        <h2 className="text-caption font-medium">{t(($) => $.project_settings.discussion)}</h2>
        <p className="text-micro text-muted-foreground [overflow-wrap:anywhere]">
          {started
            ? t(($) => $.project_settings.discussion_with, { name: getActorName("agent", project.lead_agent_id!) })
            : t(($) => $.project_settings.discussion_none)}
        </p>
      </div>
      <Button
        variant="outline"
        size="xs"
        aria-expanded={started ? undefined : choosing}
        onClick={() => {
          if (!started) return setChoosing((was) => !was);
          onClose();
          router.push(paths.chatSession(project.chat_session_id!));
        }}
      >
        {started ? t(($) => $.project_settings.discussion_open) : t(($) => $.project_settings.discussion_choose)}
      </Button>
      {!started && choosing && (
        <div className="basis-full">
          <ProjectLeadChooser project={project} onSelect={startWith} disabled={start.isPending} />
        </div>
      )}
    </section>
  );
}
