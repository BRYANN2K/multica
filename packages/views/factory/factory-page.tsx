"use client";

/**
 * The Tasks page: the factory as a map, or the same tasks as today's board and
 * list. Where it is (factory, step, task, editing) lives in the address.
 */

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useStore } from "zustand";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { factorySummariesOptions } from "@multica/core/factory/queries";
import { useFactoryUiStore, factoryDraftKey, type FactoryLayout } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueScopeKey } from "@multica/core/issues/surface/scope";
import { getIssueSurfaceViewStore } from "@multica/core/issues/stores/surface-view-store";
import {
  issueWorkflowListOptions,
  resolveProjectWorkflow,
  useDeleteIssueWorkflow,
} from "@multica/core/issue-workflows";
import { useModalStore } from "@multica/core/modals";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow, Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ChevronDown, ChevronRight, Gauge, ListFilter, ListTodo, MessageSquare, Pencil, Plus } from "@multica/ui/icons";
import { useStartChatWithDraft } from "../chat/use-start-chat-with-draft";
import { SegmentedToggle } from "../common/segmented-toggle";
import { useT } from "../i18n";
import { IssueSurface } from "../issues/surface/issue-surface";
import { IssueViewHeader } from "../issue-views/view-header";
import { CollectionPageState } from "../layout/collection-page";
import { useWorkflowPermissions } from "../workflows/permissions";
import { CreateFactory } from "./create-factory";
import { emptyDraft, draftOf, freeName, type Draft } from "./draft";
import { FactoryEditor } from "./factory-editor";
import { FactoryList } from "./factory-list";
import { LinkProject } from "./link-project";
import { MapScreen } from "./map-screen";
import { FactorySelect } from "./select";
import { useFactoryLive } from "./use-factory";
import { useFactoryUrl } from "./url";

const LAYOUTS = ["map", "board", "list"] as const;

function Switcher({ layout, onChange }: { layout: FactoryLayout; onChange: (layout: FactoryLayout) => void }) {
  const { t } = useT("factory");
  return (
    <div role="group" aria-label={t(($) => $.views.label)} className="shrink-0">
      <SegmentedToggle value={layout} onChange={onChange} options={LAYOUTS.map((key) => [key, t(($) => $.views[key])] as const)} />
    </div>
  );
}

export function FactoryPage({ projectId }: { projectId?: string }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const url = useFactoryUrl();
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery(projectListOptions(wsId));
  const remembered = useFactoryUiStore((s) => s.workflow[wsId]);
  const storedLayout = useFactoryUiStore((s) => s.layout[wsId]);
  const setLayoutStored = useFactoryUiStore((s) => s.setLayout);
  const setWorkflow = useFactoryUiStore((s) => s.setWorkflow);

  const scopeProject = projectId ?? url.params.get("project") ?? undefined;
  const project = (projects.data ?? []).find((p) => p.id === scopeProject);
  const list = (workflows.data ?? []) as FactoryWorkflow[];
  const wanted = url.params.get("factory");
  const named =
    list.find((w) => w.id === wanted) ??
    (project ? (resolveProjectWorkflow(list, project) as FactoryWorkflow | null) : null) ??
    list.find((w) => w.id === remembered);
  // Nobody asked for one: the factory with the most open tasks, not an empty one.
  const unsure = !named && list.length > 1;
  const summaries = useQuery({ ...factorySummariesOptions(wsId), enabled: unsure });
  const busiest = [...(summaries.data?.workflows ?? [])].sort((a, b) => b.open - a.open)[0];
  const workflow =
    named ??
    (busiest && busiest.open > 0 ? list.find((w) => w.id === busiest.workflow_id) : undefined) ??
    list.find((w) => w.is_default) ??
    list[0];

  // A saved view is a board or a list: it keeps opening as one.
  const asked = url.params.get("layout") as FactoryLayout | null;
  const viewing = url.params.get("view") !== null;
  const scope = useMemo(
    () => (projectId ? ({ type: "project", projectId } as const) : ({ type: "workspace" } as const)),
    [projectId],
  );
  const surface = useMemo(() => getIssueSurfaceViewStore(issueScopeKey(scope)), [scope]);
  const mode = useStore(surface, (s) => s.viewMode);
  const layout: FactoryLayout =
    asked && LAYOUTS.includes(asked) ? asked : viewing ? (mode === "list" ? "list" : "board") : (storedLayout ?? "map");

  const changeLayout = useCallback(
    (next: FactoryLayout) => {
      setLayoutStored(wsId, next);
      if (next !== "map") surface.getState().setViewMode(next);
      // The board of a factory's map is that factory's board.
      const shown: Record<string, string | null> = next !== "map" && layout === "map" && !projectId && wanted !== "all" ? { factory: workflow?.id ?? null } : {};
      url.go({ ...shown, layout: next, step: null, task: null, edit: null, measures: null, ...(next === "map" ? { view: null } : {}) });
    },
    [setLayoutStored, wsId, surface, url, layout, projectId, wanted, workflow?.id],
  );
  // A board or list named in the address opens as that one, whatever was open last.
  useEffect(() => {
    if (!viewing && (asked === "board" || asked === "list")) surface.getState().setViewMode(asked);
  }, [asked, surface, viewing]);
  // Choosing board or list in the surface's own menu moves the switch with it.
  const seen = useRef({ surface, mode });
  useEffect(() => {
    const chosen = seen.current.surface === surface && seen.current.mode !== mode;
    seen.current = { surface, mode };
    if (layout === "map" || viewing || !chosen) return;
    const now = mode === "list" ? "list" : "board";
    if (now !== layout) {
      setLayoutStored(wsId, now);
      url.swap({ layout: now });
    }
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  if (layout !== "map") {
    // Named in the address, board and list hold to that factory; otherwise every task.
    const held = projectId ? undefined : list.find((w) => w.id === wanted);
    const followers = (projects.data ?? []).filter((p) => (p.workflow_id ? p.workflow_id === held?.id : held?.is_default));
    const chosen = url.params.get("project");
    const factory =
      held && projects.isSuccess
        ? {
            workflow: held,
            projectIds: followers.map((p) => p.id).filter((id) => !chosen || id === chosen),
            includeNoProject: held.is_default && !chosen,
          }
        : undefined;
    const switcher = <Switcher layout={layout} onChange={changeLayout} />;
    return (
      <Surface
        projectId={projectId}
        project={project}
        scope={scope}
        factory={factory}
        banner={held && !held.is_default && projects.isSuccess && followers.length === 0 ? <LinkProject workflow={held} projects={projects.data ?? []} /> : null}
        switcher={
          projectId || list.length < 2 ? (
            switcher
          ) : (
            <div className="flex shrink-0 items-center gap-2">
              <FactorySelect
                label={t(($) => $.header.switch)}
                value={held?.id ?? ""}
                onChange={(id) => url.swap({ factory: id || null, project: null, view: null })}
                options={[{ value: "", label: t(($) => $.header.all_factories) }, ...list.map((w) => ({ value: w.id, label: w.name }))]}
                className="w-36 shrink-0 @max-4xl/issue-header:w-24"
              />
              {switcher}
            </div>
          )
        }
      />
    );
  }

  // Waited for, so the factory shown first does not change under the person.
  if ((workflows.isPending && !workflows.isError) || (unsure && summaries.isLoading))
    return (
      <div role="status" className="flex flex-1 items-center justify-center">
        <Spinner className="size-4" aria-label={t(($) => $.sheet.loading)} />
      </div>
    );
  if (workflows.isError && list.length === 0)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 justify-end px-5 py-2">
          <Switcher layout={layout} onChange={changeLayout} />
        </div>
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
          <p className="text-title-sm font-semibold">{t(($) => $.map.error_title)}</p>
          <p className="text-body text-muted-foreground">{t(($) => $.map.error_description)}</p>
          <Button size="sm" variant="outline" onClick={() => void workflows.refetch()}>{t(($) => $.map.retry)}</Button>
        </div>
      </div>
    );

  return (
    <Factory
      workflows={list}
      workflow={workflow}
      projectId={scopeProject}
      scoped={!!projectId}
      project={project}
      projects={projects.data ?? []}
      projectsLoaded={projects.isSuccess}
      switcher={<Switcher layout={layout} onChange={changeLayout} />}
      onShown={(id) => setWorkflow(wsId, id)}
    />
  );
}

function Surface({
  projectId,
  project,
  scope,
  factory,
  banner,
  switcher,
}: {
  banner?: React.ReactNode;
  projectId?: string;
  project: Project | undefined;
  scope: { type: "workspace" } | { type: "project"; readonly projectId: string };
  factory?: React.ComponentProps<typeof IssueSurface>["factory"];
  switcher: React.ReactNode;
}) {
  const { t } = useT("issues");
  const startChat = useStartChatWithDraft();
  if (projectId && !project)
    return (
      <div role="status" className="flex flex-1 items-center justify-center">
        <Spinner className="size-4" />
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {banner}
      <IssueSurface
        scope={scope}
        factory={factory}
        createDefaults={factory && !factory.workflow.is_default && factory.projectIds[0] ? { project_id: factory.projectIds[0] } : undefined}
        modes={projectId ? ["board", "list", "table", "swimlane", "gantt"] : ["board", "list", "table", "swimlane"]}
        batchToolbar="list"
        renderHeader={({ controller }) => (
          <IssueViewHeader
            controller={controller}
            base={projectId && project ? { kind: "project", project } : { kind: "workspace" }}
            afterTitle={switcher}
            hideWorkflow={!!factory}
          />
        )}
        renderEmpty={({ controller, canCreate }) => (
          <CollectionPageState
            icon={ListTodo}
            title={t(($) => $.page.empty_title)}
            description={t(($) => $.page.empty_description)}
            actions={
              canCreate && !banner && (
                <>
                  <Button size="sm" onClick={() => controller.openCreateIssue()}>
                    <Plus aria-hidden="true" />
                    {t(($) => $.views.new_issue)}
                  </Button>
                  {startChat ? (
                    <Button variant="outline" size="sm" onClick={() => startChat(t(($) => $.page.break_down_prompt))}>
                      <MessageSquare aria-hidden="true" />
                      {t(($) => $.page.break_down_with_chat)}
                    </Button>
                  ) : null}
                </>
              )
            }
          />
        )}
      />
    </div>
  );
}

function Factory({
  workflows,
  workflow,
  projectId,
  scoped,
  project,
  projects,
  projectsLoaded,
  switcher,
  onShown,
}: {
  workflows: readonly FactoryWorkflow[];
  workflow: FactoryWorkflow | undefined;
  projectId: string | undefined;
  /** The project comes from the route, not from the filter. */
  scoped: boolean;
  project: Project | undefined;
  projects: readonly Project[];
  projectsLoaded: boolean;
  switcher: React.ReactNode;
  onShown: (workflowId: string) => void;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const url = useFactoryUrl();
  const { canCreateWorkflow } = useWorkflowPermissions(project, workflow);
  const creating = url.params.get("new") === "1";
  const listing = url.params.get("factory") === "all";
  const editing = url.params.get("edit") === "1";
  const [seed, setSeed] = useState<{ draft: Draft; round: number } | null>(null);

  useEffect(() => {
    if (workflow && !listing && !creating) onShown(workflow.id);
  }, [workflow?.id, listing, creating]); // eslint-disable-line react-hooks/exhaustive-deps

  const openFactory = (id: string) => url.go({ factory: id, new: null, edit: null, step: null, task: null, measures: null }, scoped ? paths.issues() : undefined);
  const openNew = () => {
    setSeed(null);
    url.go({ new: "1", edit: null, step: null, task: null, measures: null });
  };

  if (creating || (!workflow && canCreateWorkflow && !listing)) {
    if (seed)
      return (
        <NewFactory
          key={seed.round}
          seed={seed.draft}
          onClose={() => setSeed(null)}
          onCreated={(id) => {
            setSeed(null);
            url.swap({ factory: id, new: null });
          }}
        />
      );
    return (
      <CreateFactory
        onCancel={workflow ? () => url.go({ new: null }) : undefined}
        onStart={(draft) => {
          // Choosing a source starts over; "continue" keeps what was there.
          const key = factoryDraftKey(wsId, "new");
          const kept = useFactoryUiStore.getState().drafts[key]?.draft;
          if (draft) useFactoryUiStore.getState().setDraft(key, null);
          const next = draft ?? (kept as Draft) ?? emptyDraft();
          setSeed({ draft: { ...next, name: freeName(next.name, workflows.map((w) => w.name)) }, round: Date.now() });
        }}
      />
    );
  }

  if (listing) return <FactoryList onOpen={openFactory} onNew={canCreateWorkflow ? openNew : undefined} />;

  if (!workflow)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
        <p className="text-title-sm font-semibold">{t(($) => $.map.none_title)}</p>
        <p className="text-body text-muted-foreground">{t(($) => $.map.none_description)}</p>
        {switcher}
      </div>
    );

  const usedBy = projects.filter((p) => (p.workflow_id ? p.workflow_id === workflow.id : workflow.is_default));
  // A task with no project lands in Default: in any other factory a new one takes one of its projects.
  const unused = !workflow.is_default && projectsLoaded && usedBy.length === 0;
  const taskProject = projectId ?? (workflow.is_default ? undefined : usedBy[0]?.id);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!editing && (
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-surface-border px-5 py-2">
          <nav className="flex min-w-0 items-center gap-1.5 text-body">
            {project && (
              <>
                <span className="max-w-40 truncate text-muted-foreground" title={project.title}>{project.title}</span>
                <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              </>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button type="button" aria-label={t(($) => $.header.switch)} className="flex min-w-0 items-center gap-1 rounded-md px-1 font-semibold hover:bg-accent">
                    <span dir="auto" className="max-w-64 truncate" title={workflow.name}>{workflow.name}</span>
                    <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                }
              />
              <DropdownMenuContent align="start" className="max-h-96 w-64 overflow-y-auto">
                <DropdownMenuItem onClick={() => url.go({ factory: "all", step: null, task: null, measures: null })}>{t(($) => $.header.all_factories)}</DropdownMenuItem>
                {canCreateWorkflow && (
                  <DropdownMenuItem onClick={openNew}>
                    <Plus aria-hidden className="size-3.5" />
                    {t(($) => $.header.new_factory)}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                {workflows.map((w) => (
                  <DropdownMenuItem key={w.id} onClick={() => openFactory(w.id)} aria-current={w.id === workflow.id ? "true" : undefined}>
                    <span className="truncate">{w.name}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </nav>
          {switcher}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {!scoped && usedBy.length > 0 && (
              <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
                <ListFilter aria-hidden className="size-3.5" />
                <FactorySelect
                  label={t(($) => $.header.filter)}
                  value={projectId ?? ""}
                  onChange={(value) => url.swap({ project: value || null })}
                  options={[{ value: "", label: t(($) => $.header.all_projects) }, ...usedBy.map((p) => ({ value: p.id, label: p.title }))]}
                  className="max-w-44"
                />
              </div>
            )}
            <Button variant="ghost" size="sm" aria-pressed={url.params.get("measures") === "1"} onClick={() => url.go({ measures: url.params.get("measures") ? null : "1", task: null, step: null })}>
              <Gauge aria-hidden />
              {t(($) => $.header.measures)}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => url.go({ edit: "1", step: null, task: null, measures: null })}>
              <Pencil aria-hidden />
              {t(($) => $.header.edit)}
            </Button>
            <Button size="sm" disabled={unused} onClick={() => useModalStore.getState().open("create-issue", taskProject ? { project_id: taskProject } : null)}>
              <Plus aria-hidden />
              {t(($) => $.header.new_task)}
            </Button>
          </div>
        </header>
      )}
      {!editing && unused && <LinkProject workflow={workflow} projects={projects} />}
      {editing ? (
        <SavedFactory
          key={workflow.id}
          workflow={workflow}
          onClose={() => url.go({ edit: null, step: null })}
          onDuplicate={() => {
            useFactoryUiStore.getState().setDraft(factoryDraftKey(wsId, "new"), null);
            const name = freeName(t(($) => $.create.copy_named, { name: workflow.name }), workflows.map((w) => w.name));
            setSeed({ draft: { ...draftOf(workflow), name }, round: Date.now() });
            url.go({ new: "1", edit: null, step: null });
          }}
          onDeleted={() => url.swap({ factory: "all", edit: null, step: null })}
          initialStep={url.params.get("step")}
        />
      ) : (
        <MapScreen key={workflow.id} workflow={workflow} projectId={projectId} />
      )}
    </div>
  );
}

/** A factory being made: nothing is saved on the server until it is created. */
export function NewFactory({ seed, onClose, onCreated }: { seed: Draft; onClose: () => void; onCreated: (id: string) => void }) {
  const { canCreateWorkflow, isAdmin } = useWorkflowPermissions();
  return (
    <FactoryEditor
      workflow={null}
      seed={seed}
      storageId="new"
      canEdit={canCreateWorkflow}
      canDuplicate={false}
      canCreateStatus={isAdmin}
      onClose={onClose}
      onCreated={onCreated}
    />
  );
}

function SavedFactory({
  workflow,
  onClose,
  onDuplicate,
  onDeleted,
  initialStep,
}: {
  workflow: FactoryWorkflow;
  onClose: () => void;
  onDuplicate: () => void;
  onDeleted: () => void;
  initialStep: string | null;
}) {
  const { t } = useT("issues");
  const { canEditWorkflow, canCreateWorkflow, isAdmin } = useWorkflowPermissions(null, workflow);
  const remove = useDeleteIssueWorkflow();
  const live = useFactoryLive(workflow, {});
  const [seed] = useState(() => draftOf(workflow));
  return (
    <FactoryEditor
      workflow={workflow}
      seed={seed}
      storageId={workflow.id}
      canEdit={canEditWorkflow}
      canDuplicate={canCreateWorkflow}
      canCreateStatus={isAdmin}
      live={live.data}
      initialStep={initialStep}
      onClose={onClose}
      onCreated={() => {}}
      onDuplicate={onDuplicate}
      onDelete={() =>
        remove.mutateAsync(workflow.id).then(
          () => {
            toast.success(t(($) => $.workflows.settings.deleted));
            onDeleted();
          },
          (error: unknown) => toast.error(clientErrorMessage(error) ?? t(($) => $.workflows.settings.delete_error)),
        )
      }
    />
  );
}
