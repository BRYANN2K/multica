"use client";

/**
 * The factory page: one header over the map, the board, the list and the
 * measures. Where it is (factory, project, step, task, editing) lives in the
 * address.
 */

import { useCallback, useEffect, useMemo, useState, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useStore } from "zustand";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { factorySummariesOptions } from "@multica/core/factory/queries";
import { useFactoryUiStore, factoryDraftKey, type FactoryLayout } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import { useArchiveIssueStatus } from "@multica/core/issue-statuses";
import type { ViewMode } from "@multica/core/issues/stores/view-store";
import { ViewStoreProvider } from "@multica/core/issues/stores/view-store-context";
import {
  issueWorkflowListOptions,
  projectStudio,
  resolveProjectWorkflow,
  useDeleteIssueWorkflow,
} from "@multica/core/issue-workflows";
import { useModalStore } from "@multica/core/modals";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { useCurrentMember } from "@multica/core/permissions";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow, Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ListTodo, MessageSquare, Plus } from "@multica/ui/icons";
import { useStartChatWithDraft } from "../chat/use-start-chat-with-draft";
import { auditPoint, StudioStart } from "../dossier";
import { useT } from "../i18n";
import { IssueSurface } from "../issues/surface/issue-surface";
import type { IssueCreateDefaults } from "../issues/surface/types";
import type { IssueSurfaceController } from "../issues/surface/use-issue-surface-controller";
import { ViewBaselineProvider } from "../issues/surface/view-baseline-context";
import { CollectionPageState } from "../layout/collection-page";
import { useNavigation } from "../navigation";
import { useWorkflowPermissions } from "../workflows/permissions";
import { CreateFactory } from "./create-factory";
import { emptyDraft, draftOf, freeName, type Draft } from "./draft";
import { FactoryEditor } from "./factory-editor";
import { FactoryHeader } from "./factory-header";
import { FactoryList } from "./factory-list";
import { LinkProject } from "./link-project";
import { MapScreen } from "./map-screen";
import { MeasuresPage } from "./measures-page";
import { orphanStatuses } from "./orphan-statuses";
import { useFactoryLive, useFactoryNames } from "./use-factory";
import { useViewSurface, type ViewSurface } from "./use-view-surface";
import { useFactoryUrl } from "./url";
import { ViewTools } from "./view-tools";

const LAYOUTS = ["map", "board", "list"] as const;
/** Every parameter that says where in the factory one is. None of them: a bare door. */
const PLACE_PARAMS = ["factory", "project", "view", "layout", "task", "step", "measures", "edit", "new", "show", "start"];

/** The segment a board or list preference belongs under. */
const familyOf = (mode: ViewMode): "board" | "list" => (mode === "board" || mode === "swimlane" ? "board" : "list");

export function FactoryPage({ projectId, lead }: { projectId?: string; /** Stands first in the header, such as the way back to the page around. */ lead?: ReactNode }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const address = useFactoryUrl();
  // Going anywhere else in the factory leaves the start of a task.
  const url = useMemo(
    () => ({ ...address, go: (params: Record<string, string | null>, path?: string) => address.go({ start: null, ...params }, path) }),
    [address],
  );
  const paths = useWorkspacePaths();
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const projects = useQuery(projectListOptions(wsId));
  const remembered = useFactoryUiStore((s) => s.workflow[wsId]);
  const storedLayout = useFactoryUiStore((s) => s.layout[wsId]);
  const storedProject = useFactoryUiStore((s) => s.project[wsId]);
  const setLayoutStored = useFactoryUiStore((s) => s.setLayout);
  const setWorkflow = useFactoryUiStore((s) => s.setWorkflow);
  const setStoredProject = useFactoryUiStore((s) => s.setProject);
  const { role } = useCurrentMember(wsId);

  const param = url.params.get("project");
  const scopeProject = projectId ?? param ?? undefined;
  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const project = projectList.find((p) => p.id === scopeProject);
  const list = (workflows.data ?? []) as FactoryWorkflow[];
  const wanted = url.params.get("factory");
  const view = url.params.get("view");
  // The project's factory is the one that holds its tasks, whatever the address
  // says, unless it names a studio of the project's pipeline.
  const studio = projectStudio(list, project, wanted) as FactoryWorkflow | null;
  const ofProject = project ? (studio ?? (resolveProjectWorkflow(list, project) as FactoryWorkflow | null)) : null;
  const named = ofProject ?? list.find((w) => w.id === wanted) ?? list.find((w) => w.id === remembered);
  // Nobody asked for one: the factory with the most open tasks, not an empty one.
  const unsure = !named && list.length > 1;
  const summaries = useQuery({ ...factorySummariesOptions(wsId), enabled: unsure });
  const busiest = [...(summaries.data?.workflows ?? [])].sort((a, b) => b.open - a.open)[0];
  const workflow =
    named ??
    (busiest && busiest.open > 0 ? list.find((w) => w.id === busiest.workflow_id) : undefined) ??
    list.find((w) => w.is_default) ??
    list[0];
  // Every factory: chosen, or a view opened from elsewhere that names none.
  const everything = !scopeProject && (wanted === "all" || (list.length > 1 && !!view && !wanted));

  const surface = useViewSurface(scopeProject);
  const mode = useStore(surface.store, (s) => s.viewMode);
  const asked = url.params.get("layout") as FactoryLayout | null;
  const layout: FactoryLayout =
    asked && LAYOUTS.includes(asked) ? asked : view ? familyOf(mode) : (storedLayout ?? "map");
  const measuring = url.params.get("measures") === "1";
  const editing = url.params.get("edit") === "1";
  const creating = url.params.get("new") === "1";
  const start = url.params.get("start");

  // The address and the view's own preference say the same: a change of
  // address sets the preference, a choice in Display or a saved view moves the
  // address.
  const seen = useRef<{ store: unknown; layout: FactoryLayout } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = { store: surface.store, layout };
    if (layout === "map" || familyOf(mode) === layout) return;
    const addressMoved = before ? before.layout !== layout : !view;
    if (addressMoved) surface.store.getState().setViewMode(layout);
    else {
      setLayoutStored(wsId, familyOf(mode));
      url.swap({ layout: familyOf(mode) });
    }
  }, [mode, layout, surface.store]); // eslint-disable-line react-hooks/exhaustive-deps

  // A link with a factory and a project of another one: say it, and open that one.
  const told = useRef("");
  useEffect(() => {
    if (!ofProject || !project || !wanted || wanted === ofProject.id) return;
    if (wanted === "all") return url.swap({ factory: ofProject.id });
    const key = `${project.id}:${wanted}`;
    if (told.current !== key) {
      told.current = key;
      toast.info(t(($) => $.header.other_factory, { project: project.title, factory: ofProject.name }));
    }
    url.swap({ factory: ofProject.id });
  }, [ofProject?.id, project?.id, wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  // The project chosen stays chosen, until it is cleared here.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || projectId) return;
    arrived.current = true;
    if (!param && storedProject && PLACE_PARAMS.every((key) => url.params.get(key) === null)) url.swap({ project: storedProject });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (param) setStoredProject(wsId, param);
  }, [param, wsId, setStoredProject]);
  // A project that is gone does not leave an empty factory behind.
  useEffect(() => {
    if (!param || !projects.isSuccess || projects.isFetching || project) return;
    setStoredProject(wsId, null);
    url.swap({ project: null });
  }, [param, projects.isSuccess, projects.isFetching, !!project]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // While the factories are being counted, the one shown is nobody's choice yet.
    if (workflow && !everything && !creating && !(unsure && summaries.isLoading)) setWorkflow(wsId, workflow.id);
  }, [workflow?.id, everything, creating, unsure, summaries.isLoading, wsId, setWorkflow]); // eslint-disable-line react-hooks/exhaustive-deps

  const here = everything ? "all" : (workflow?.id ?? null);
  const goTo = useCallback(
    (params: Record<string, string | null>) => url.go(params, projectId ? paths.issues() : undefined),
    [url, projectId, paths],
  );
  const changeLayout = useCallback(
    (next: FactoryLayout) => {
      setLayoutStored(wsId, next);
      // Pressing the segment already shown leaves the grid or the swimlanes.
      const again = next === layout && !measuring;
      if (next !== "map" && (again || familyOf(surface.store.getState().viewMode) !== next)) surface.store.getState().setViewMode(next);
      url.go({ factory: here, layout: next, step: null, task: null, edit: null, measures: null });
    },
    [setLayoutStored, wsId, surface.store, layout, measuring, url, here],
  );
  const needList = useCallback(
    (chosen?: ViewMode) => {
      if (chosen) surface.store.getState().setViewMode(chosen);
      const next = familyOf(surface.store.getState().viewMode);
      setLayoutStored(wsId, next);
      url.go({ factory: here, layout: next, step: null, task: null, measures: null });
    },
    [surface.store, setLayoutStored, wsId, url, here],
  );
  const openView = useCallback(
    (viewId: string | null) => {
      surface.setActive(viewId);
      const next = layout === "map" || measuring ? familyOf(surface.store.getState().viewMode) : null;
      // Naming the factory keeps the view inside the one being looked at.
      url.go({ view: viewId, factory: here, ...(next ? { layout: next, step: null, task: null, measures: null } : {}) });
    },
    [surface, layout, measuring, url, here],
  );

  const openFactory = (id: string) => {
    const inStudio = !!projectStudio(list, project, id);
    const keeps = inStudio || (!!project && (resolveProjectWorkflow(list, project)?.id ?? null) === id);
    if (!keeps) setStoredProject(wsId, null);
    const place = { factory: id, project: keeps ? param : null, new: null, edit: null, step: null, task: null };
    // Between a project's studios and its own factory, stay on its page.
    if (keeps && project?.pipeline_workflow_id) url.go(place);
    else goTo(place);
  };
  const allFactories = () => {
    setStoredProject(wsId, null);
    goTo({ factory: "all", project: null, edit: null, step: null, task: null });
  };
  const openProject = (id: string | null) => {
    const next = projectList.find((p) => p.id === id);
    const target = next ? (projectStudio(list, next, workflow?.id) ?? resolveProjectWorkflow(list, next)) : null;
    if (!next) setStoredProject(wsId, null);
    if (next && target && workflow && !everything && target.id !== workflow.id)
      toast.info(t(($) => $.header.other_factory, { project: next.title, factory: target.name }));
    goTo({ project: id, factory: target?.id ?? here, step: null, task: null });
  };

  const { canCreateWorkflow, canEditWorkflow } = useWorkflowPermissions(project, workflow);
  const [seed, setSeed] = useState<{ draft: Draft; round: number } | null>(null);
  const openNew = () => {
    setSeed(null);
    goTo({ new: "1", edit: null, step: null, task: null, measures: null });
  };

  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const [chips, setChips] = useState<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);

  const none = workflows.isSuccess && list.length === 0;
  if (creating || (layout === "map" && !measuring && none && canCreateWorkflow && wanted !== "all")) {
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
          setSeed({ draft: { ...next, name: freeName(next.name, list.map((w) => w.name)) }, round: Date.now() });
        }}
      />
    );
  }

  if (editing && workflow)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <SavedFactory
          key={workflow.id}
          workflow={workflow}
          onClose={() => url.go({ edit: null, step: null })}
          onDuplicate={() => {
            useFactoryUiStore.getState().setDraft(factoryDraftKey(wsId, "new"), null);
            const name = freeName(t(($) => $.create.copy_named, { name: workflow.name }), list.map((w) => w.name));
            setSeed({ draft: { ...draftOf(workflow), name }, round: Date.now() });
            url.go({ new: "1", edit: null, step: null });
          }}
          onDeleted={() => url.swap({ factory: "all", edit: null, step: null })}
          initialStep={url.params.get("step")}
        />
      </div>
    );

  const usedBy = workflow ? projectList.filter((p) => (p.workflow_id ? p.workflow_id === workflow.id : workflow.is_default)) : [];
  // A studio needs no project of its own: the pipeline's project sends it tasks.
  const unused =
    !!workflow && !everything && !studio && !workflow.is_default && projects.isSuccess && usedBy.length === 0;
  // With no project on screen the dialog takes one of the factory's, and says it did.
  // A factory that says how a task starts is asked in place, by what it says.
  const starts = !everything && !!workflow?.starting_points?.length;
  const audit = everything ? undefined : auditPoint(workflow);
  const openStart = (key: string) => url.go({ factory: here, start: key, step: null, task: null, edit: null, measures: null });
  const newTask = () =>
    starts
      ? openStart("1")
      : useModalStore.getState().open("create-issue", {
          source: "factory",
          ...(!everything && workflow ? { workflow_id: workflow.id } : {}),
          ...(scopeProject ? { project_id: scopeProject } : {}),
        });
  const starting = starts && !!start && !measuring;

  // Waited for, so the factory shown first does not change under the person.
  const waiting = (workflows.isPending && !workflows.isError) || (unsure && summaries.isLoading);
  const spinner = (
    <div role="status" className="flex flex-1 items-center justify-center">
      <Spinner className="size-4" aria-label={t(($) => $.sheet.loading)} />
    </div>
  );
  const tools = (controller?: IssueSurfaceController) => (
    <ViewTools
      surface={surface}
      controller={controller}
      projectId={scopeProject}
      controls={controls}
      chips={chips}
      compact={compact}
      unfiltered={!controller}
      onNeedList={needList}
      onOpenView={openView}
    />
  );

  let body: React.ReactNode;
  if (waiting || (projectId && !project && projects.isPending)) body = spinner;
  else if (workflows.isError && list.length === 0)
    body = (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
        <p className="text-title-sm font-semibold">{t(($) => $.map.error_title)}</p>
        <p className="text-body text-muted-foreground">{t(($) => $.map.error_description)}</p>
        <Button size="sm" variant="outline" onClick={() => void workflows.refetch()}>{t(($) => $.map.retry)}</Button>
      </div>
    );
  else if (starting) body = <StartHere key={`${workflow!.id}:${start}`} workflowId={workflow!.id} projectId={scopeProject} startKey={start} />;
  else if (measuring)
    body = (
      <MeasuresPage
        workflow={everything ? undefined : workflow}
        projectId={scopeProject}
        onStep={(step) => url.go({ layout: "map", measures: null, step, factory: here })}
      />
    );
  else if (layout !== "map")
    body = (
      <Surface
        projectId={scopeProject}
        workflow={everything ? undefined : workflow}
        projects={projectList}
        projectsLoaded={projects.isSuccess}
        studioId={studio?.id}
        surface={surface}
        renderTools={tools}
        unused={unused}
      />
    );
  else if (everything)
    body = <FactoryList onOpen={openFactory} onNew={canCreateWorkflow ? openNew : undefined} />;
  else if (!workflow)
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
        <p className="text-title-sm font-semibold">{t(($) => $.map.none_title)}</p>
        <p className="text-body text-muted-foreground">{t(($) => $.map.none_description)}</p>
      </div>
    );
  else body = <MapScreen key={workflow.id} workflow={workflow} projectId={scopeProject} />;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <FactoryHeader
        lead={lead}
        factories={list}
        factory={everything ? undefined : workflow}
        onFactory={openFactory}
        onAllFactories={allFactories}
        onNewFactory={canCreateWorkflow ? openNew : undefined}
        layout={measuring || starting ? null : layout}
        onLayout={changeLayout}
        projects={projectList}
        project={project}
        onProject={openProject}
        controls={setControls}
        measuring={measuring}
        onMeasures={() => url.go({ measures: measuring ? null : "1", task: null, step: null })}
        onEdit={workflow && !everything ? () => url.go({ edit: "1", step: null, task: null, measures: null }) : undefined}
        audit={audit}
        onAudit={role === "guest" || !audit ? undefined : () => openStart(audit.key)}
        onNewTask={role === "guest" ? undefined : newTask}
        newTaskDisabled={unused}
        onCompact={setCompact}
      />
      <div ref={setChips} />
      {unused && workflow && <LinkProject workflow={workflow} projects={projectList} />}
      {/* An agent may not loosen a person's step: it leaves a draft, which nobody sees from the map. */}
      {workflow?.draft && !everything && canEditWorkflow && !starting && (
        <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-surface-border bg-warning/10 px-5 py-1.5 text-caption">
          <span className="min-w-0">{t(($) => $.map.draft_waits)}</span>
          <Button size="xs" variant="outline" onClick={() => url.go({ edit: "1", step: null, task: null, measures: null })}>
            {t(($) => $.map.draft_review)}
          </Button>
        </div>
      )}
      {/* The surface draws the tools itself, with what its rows count. */}
      {!starting && (measuring || layout === "map" || waiting) && (
        <ViewStoreProvider store={surface.store}>
          <ViewBaselineProvider baseline={surface.baseline}>{tools()}</ViewBaselineProvider>
        </ViewStoreProvider>
      )}
      {body}
    </div>
  );
}

/** The start of a task, in the place of the map; the task opens once it exists. */
function StartHere({ workflowId, projectId, startKey }: { workflowId: string; projectId: string | undefined; startKey: string }) {
  const { push } = useNavigation();
  const paths = useWorkspacePaths();
  return (
    <StudioStart
      workflowId={workflowId}
      projectId={projectId}
      startKey={startKey === "1" ? null : startKey}
      onCreated={(issue) => push(paths.issueDetail(issueRouteRef(issue)))}
    />
  );
}

function Surface({
  projectId,
  workflow,
  projects,
  projectsLoaded,
  studioId,
  surface,
  renderTools,
  unused,
}: {
  projectId: string | undefined;
  /** Undefined shows the tasks of every factory. */
  workflow: FactoryWorkflow | undefined;
  projects: readonly Project[];
  projectsLoaded: boolean;
  /** The project's studio shown, which its new tasks follow. */
  studioId: string | undefined;
  surface: ViewSurface;
  renderTools: (controller: IssueSurfaceController) => React.ReactNode;
  unused: boolean;
}) {
  const { t } = useT("issues");
  const { t: tf } = useT("factory");
  const startChat = useStartChatWithDraft();
  const mode = useStore(surface.store, (s) => s.viewMode);
  // The timeline is drawn for one project only, as is a view saved on one.
  const ofProject = !!projectId && (surface.ofProject || mode === "gantt");
  const scope = useMemo(
    () => (ofProject ? ({ type: "project", projectId: projectId! } as const) : ({ type: "workspace" } as const)),
    [ofProject, projectId],
  );
  const factory = useMemo(() => {
    if (!workflow || !projectsLoaded) return undefined;
    const followers = projects.filter((p) => (p.workflow_id ? p.workflow_id === workflow.id : workflow.is_default));
    return {
      workflow,
      projectIds: projectId ? [projectId] : followers.map((p) => p.id),
      includeNoProject: workflow.is_default && !projectId,
    };
  }, [workflow, projects, projectsLoaded, projectId]);
  // A column's "+" opens the same way as "New task": the factory is said, the project only when chosen.
  const createDefaults = projectId
    ? ({ project_id: projectId, ...(studioId ? { workflow_id: studioId } : {}) } as IssueCreateDefaults)
    : factory && !factory.workflow.is_default
      ? ({ source: "factory", workflow_id: factory.workflow.id } as IssueCreateDefaults)
      : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <IssueSurface
        scope={scope}
        overrideStore={surface.store}
        factory={factory}
        createDefaults={createDefaults}
        modes={projectId ? ["board", "list", "table", "swimlane", "gantt"] : ["board", "list", "table", "swimlane"]}
        batchToolbar="list"
        renderHeader={({ controller }) => renderTools(controller)}
        renderEmpty={({ controller, canCreate }) => (
          <CollectionPageState
            icon={ListTodo}
            title={tf(($) => $.empty.title)}
            description={tf(($) => $.empty.description)}
            actions={
              canCreate && !unused && (
                <>
                  <Button size="sm" onClick={() => controller.openCreateIssue()}>
                    <Plus aria-hidden="true" />
                    {tf(($) => $.header.new_task)}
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
  const { t: tf } = useT("factory");
  const { canEditWorkflow, canCreateWorkflow, isAdmin } = useWorkflowPermissions(null, workflow);
  const remove = useDeleteIssueWorkflow();
  const archive = useArchiveIssueStatus();
  const wsId = useWorkspaceId();
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data ?? [];
  const statuses = useFactoryNames().catalog.activeStatuses;
  // Only an admin may archive: for anyone else the steps stay.
  const orphans = isAdmin ? orphanStatuses(workflow, workflows as FactoryWorkflow[], statuses) : [];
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
      archivedWithIt={orphans.map((status) => status.name)}
      onDelete={() =>
        remove.mutateAsync(workflow.id).then(
          () => {
            toast.success(tf(($) => $.delete.done));
            // A step a task still sits on is refused, and stays. So does
            // everything on a server that cannot archive.
            for (const status of orphans) archive.mutateAsync(status.id).catch(() => {});
            onDeleted();
          },
          (error: unknown) => toast.error(clientErrorMessage(error) ?? tf(($) => $.delete.failed)),
        )
      }
    />
  );
}
