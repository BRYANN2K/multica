"use client";

/**
 * A project's tasks on the studios of its pipeline: as tracks, as columns, or as
 * the plain list. The saved views and filters are the project list's own, so the
 * three read the same tasks.
 */

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { pipelineStudios } from "@multica/core/factory/tracks";
import { useWorkspaceId } from "@multica/core/hooks";
import { isImeComposing } from "@multica/core/utils";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useViewStore } from "@multica/core/issues/stores/view-store-context";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { PIPELINE_LAYOUTS, usePipelineViewStore, type PipelineLayout } from "@multica/core/projects/pipeline-view-store";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow, Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { CircleAlert, Layers, Plus, Search, SlidersHorizontal, X } from "@multica/ui/icons";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { useT } from "../../i18n";
import { IssueViewHeader } from "../../issue-views/view-header";
import { IssueSurface } from "../../issues/surface/issue-surface";
import type { IssueSurfaceController } from "../../issues/surface/use-issue-surface-controller";
import { AppLink, useNavigation } from "../../navigation";
import { useWorkflowPermissions } from "../../workflows/permissions";
import { Columns } from "./columns";
import { Tracks } from "./tracks";
import { usePipeline } from "./use-pipeline";

const ALL_MODES = ["board", "list", "table", "swimlane", "gantt"] as const;
const LIST = ["list"] as const;

export function PipelinePage({ projectId }: { projectId: string }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const projects = useQuery(projectListOptions(wsId));
  const project = projects.data?.find((p) => p.id === projectId);
  if (projects.isPending) return <PipelineSkeleton />;
  if (!project) {
    return (
      <Said
        title={projects.isError ? t(($) => $.pipeline.failed) : t(($) => $.pipeline.not_found)}
        action={
          projects.isError ? (
            <Button variant="outline" size="sm" onClick={() => void projects.refetch()}>
              {t(($) => $.view.retry)}
            </Button>
          ) : null
        }
      />
    );
  }
  return <Surface key={project.id} project={project} />;
}

function Surface({ project }: { project: Project }) {
  const wsId = useWorkspaceId();
  const layout = usePipelineViewStore((s) => s.layouts[project.id]) ?? "tracks";
  const search = usePipelineViewStore((s) => s.searches[project.id]) ?? "";
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const first = pipelineStudios(workflows, project)[0]?.workflow.id;
  // The number of tasks is said in the header, by whoever counts them.
  const [countHost, setCountHost] = useState<HTMLElement | null>(null);
  const [viewHost, setViewHost] = useState<HTMLElement | null>(null);
  const createDefaults = { project_id: project.id, ...(first ? { workflow_id: first } : {}) };
  const list = layout === "list";

  return (
    <div data-slot="pipeline-page" className="@container/pipeline flex h-full min-h-0 flex-1 flex-col">
      <IssueSurface
        scope={{ type: "project", projectId: project.id }}
        modes={[...(list ? LIST : ALL_MODES)]}
        createDefaults={createDefaults}
        search={list ? search : undefined}
        batchToolbar={list ? "list" : "never"}
        renderHeader={({ controller }) => (
          <Header project={project} controller={controller} layout={layout} search={search} onCount={setCountHost} onViews={setViewHost} viewHost={viewHost} />
        )}
        renderBody={
          list ? undefined : ({ controller }) => <Body project={project} controller={controller} layout={layout} search={search} countHost={countHost} />
        }
      />
    </div>
  );
}

/** A first studio that says how its tasks begin is asked there; the others take the usual form. */
function useNewTask(project: Project, controller: IssueSurfaceController) {
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const first = pipelineStudios(workflows, project)[0]?.workflow;
  return () =>
    first?.starting_points?.length
      ? push(`${paths.projectFactory(project.id)}?${new URLSearchParams({ factory: first.id, start: "1" })}`)
      : controller.openCreateIssue();
}

function Header({
  project,
  controller,
  layout,
  search,
  onCount,
  onViews,
  viewHost,
}: {
  project: Project;
  controller: IssueSurfaceController;
  layout: PipelineLayout;
  search: string;
  onCount: (host: HTMLElement | null) => void;
  onViews: (host: HTMLElement | null) => void;
  viewHost: HTMLElement | null;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const guest = useIsGuest(wsId);
  const { canManageProject } = useWorkflowPermissions(project);
  const newTask = useNewTask(project, controller);
  const setLayout = usePipelineViewStore((s) => s.setLayout);
  const setSearch = usePipelineViewStore((s) => s.setSearch);
  const edit = project.pipeline_workflow_id
    ? { href: `${paths.factory()}?factory=${encodeURIComponent(project.pipeline_workflow_id)}&edit=1`, label: t(($) => $.pipeline.edit) }
    : { href: `${paths.projectFactory(project.id)}?edit=1`, label: t(($) => $.pipeline.edit_workflow) };

  return (
    <header className="flex min-h-13 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-2">
      <SegmentedToggle<PipelineLayout>
        value={layout}
        onChange={(next) => setLayout(project.id, next)}
        options={PIPELINE_LAYOUTS.map((key) => [key, t(($) => $.pipeline.layout[key])])}
      />
      <h1 className="min-w-0 truncate text-body font-semibold">{project.title}</h1>
      <span ref={onCount} aria-live="polite" className="shrink-0 text-body text-muted-foreground tabular-nums empty:hidden" />
      {/* The list's own menu of saved views, filter and reset. */}
      <div ref={onViews} className="flex min-w-0 items-center gap-1" />
      <IssueViewHeader controller={controller} base={{ kind: "project", project }} actionsHost={viewHost} hideCreate hideWorkflow />
      <div className="ml-auto flex min-w-0 items-center gap-2">
        <div className="relative w-40 min-w-24 @5xl/pipeline:w-56">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-faint-foreground" />
          <Input
            type="search"
            aria-label={t(($) => $.pipeline.search)}
            placeholder={t(($) => $.pipeline.search)}
            value={search}
            onChange={(event) => setSearch(project.id, event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event) || event.key !== "Escape") return;
              event.stopPropagation();
              if (search) setSearch(project.id, "");
              else event.currentTarget.blur();
            }}
            className="h-7 pl-7 text-caption md:text-caption [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button
              type="button"
              aria-label={t(($) => $.pipeline.clear_search)}
              onClick={() => setSearch(project.id, "")}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
        {!guest && canManageProject && (
          <Button variant="ghost" size="sm" aria-label={edit.label} title={edit.label} render={<AppLink href={edit.href} />} nativeButton={false}>
            <SlidersHorizontal />
            <span className="hidden @6xl/pipeline:inline">{edit.label}</span>
          </Button>
        )}
        {!guest && (
          <Button size="sm" onClick={newTask}>
            <Plus />
            {t(($) => $.pipeline.new_task)}
          </Button>
        )}
      </div>
    </header>
  );
}

function Body({
  project,
  controller,
  layout,
  search,
  countHost,
}: {
  project: Project;
  controller: IssueSurfaceController;
  layout: PipelineLayout;
  search: string;
  countHost: HTMLElement | null;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const clearFilters = useViewStore((s) => s.clearFilters);
  const setSearch = usePipelineViewStore((s) => s.setSearch);
  const pipeline = usePipeline(project, controller, search);
  const newTask = useNewTask(project, controller);

  if (pipeline.failed) {
    return (
      <Said
        title={t(($) => $.pipeline.failed)}
        alert
        action={
          <Button variant="outline" size="sm" onClick={pipeline.retry}>
            {t(($) => $.view.retry)}
          </Button>
        }
      />
    );
  }
  if (pipeline.loading) return <PipelineSkeleton />;

  const shown = pipeline.tasks.length;
  const count = countHost
    ? createPortal(
        shown === pipeline.total
          ? t(($) => $.pipeline.count, { count: shown })
          : t(($) => $.pipeline.count_of, { shown, count: pipeline.total }),
        countHost,
      )
    : null;

  if (pipeline.total === 0) {
    return (
      <>
        {count}
        <Said
          title={t(($) => $.pipeline.empty)}
          action={
            guest ? null : (
              <Button size="sm" onClick={newTask}>
                <Plus />
                {t(($) => $.pipeline.new_task)}
              </Button>
            )
          }
        />
      </>
    );
  }
  if (shown === 0) {
    return (
      <>
        {count}
        <Said
          title={t(($) => $.pipeline.none_matching)}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                clearFilters();
                setSearch(project.id, "");
              }}
            >
              {t(($) => $.pipeline.clear)}
            </Button>
          }
        />
      </>
    );
  }
  return (
    <>
      {count}
      {layout === "columns" ? <Columns pipeline={pipeline} projectId={project.id} /> : <Tracks project={project} pipeline={pipeline} />}
    </>
  );
}

function Said({ title, action, alert }: { title: string; action?: ReactNode; alert?: boolean }) {
  const Icon = alert ? CircleAlert : Layers;
  return (
    <div role={alert ? "alert" : "status"} className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <Icon aria-hidden className={alert ? "size-6 text-destructive" : "size-6 text-faint-foreground"} />
      <p className="text-body font-medium text-balance">{title}</p>
      {action}
    </div>
  );
}

function PipelineSkeleton() {
  return (
    <div aria-busy="true" data-testid="pipeline-loading" className="flex min-h-0 flex-1 flex-col gap-2 p-4">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Skeleton key={i} className="h-9 w-full rounded-md" />
      ))}
    </div>
  );
}
