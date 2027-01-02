"use client";

/**
 * The roads of a project's repositories: ordered branches, the step the
 * version's task reaches at each, what may be passed over, the road advised,
 * and the studio that holds versions. A project that sets nothing keeps what it
 * had.
 */

import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { projectVersionsOptions } from "@multica/core/delivery/queries";
import { useSaveDelivery } from "@multica/core/delivery/mutations";
import {
  freeRoadKey,
  MAX_ROAD_BRANCHES,
  MAX_ROADS,
  roadProblem,
  roadRepos,
  type ReleaseRoad,
  type RoadBranch,
  type RoadRepo,
} from "@multica/core/delivery/roads";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { defaultWorkflow, issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { projectDetailOptions, projectResourcesOptions, useUpdateProjectResource } from "@multica/core/projects";
import type { FactoryWorkflow, Project } from "@multica/core/types";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { Switch } from "@multica/ui/components/ui/switch";
import { FactorySelect } from "../factory/select";
import { useT } from "../i18n";
import { useStepLabel } from "../issues/utils/step-label";
import { usePlanHost } from "../projects/components/plan/plan-host";
import { useWorkflowPermissions } from "../workflows/permissions";
import { Failure, Refused, useStillOpen, Waiting } from "./parts";
import { useFollowed } from "./use-followed";

const ASIDE = ["backlog", "blocked", "cancelled"];

export interface RoadsDialogProps {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}

export function RoadsDialog({ projectId, open, onOpenChange, onOpenChangeComplete }: RoadsDialogProps) {
  const { t } = useT("delivery");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent className="flex max-h-[88%] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(($) => $.roads.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.roads.lead)}</DialogDescription>
        </DialogHeader>
        <RoadsBody key={projectId} projectId={projectId} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function RoadsBody({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const project = useQuery(projectDetailOptions(wsId, projectId));
  const resources = useQuery(projectResourcesOptions(wsId, projectId));
  const versions = useQuery(projectVersionsOptions(wsId, projectId));
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  const pipeline = useQuery(projectPipelineOptions(wsId, projectId));

  if (project.isPending || resources.isPending || versions.isPending || workflows.isPending || pipeline.isPending) return <Waiting />;
  if (project.isError || resources.isError || versions.isError || workflows.isError) {
    return (
      <Refused
        onClose={onClose}
        action={
          <Button
            onClick={() => {
              void project.refetch();
              void resources.refetch();
              void versions.refetch();
              void workflows.refetch();
            }}
          >
            {t(($) => $.retry)}
          </Button>
        }
      >
        {t(($) => $.roads.unreadable)}
      </Refused>
    );
  }
  if (!versions.data.supported) return <Refused onClose={onClose}>{t(($) => $.version.unsupported)}</Refused>;
  const repos = roadRepos(resources.data);
  if (repos.length === 0) return <Refused onClose={onClose}>{t(($) => $.roads.no_repo)}</Refused>;
  const studios = [...new Map((pipeline.data?.studios ?? []).map((s) => [s.workflow_id, s.name || s.workflow_name])).entries()];
  return (
    <RoadsForm
      project={project.data}
      repos={repos}
      stored={{ studio: versions.data.version_workflow_id ?? "", reopenForbidden: versions.data.reopen_forbidden }}
      studios={studios}
      workflows={workflows.data as FactoryWorkflow[]}
      onClose={onClose}
    />
  );
}

interface Settings {
  studio: string;
  reopenForbidden: boolean;
}

function RoadsForm({
  project,
  repos,
  stored,
  studios,
  workflows,
  onClose,
}: {
  project: Project;
  repos: RoadRepo[];
  stored: Settings;
  studios: [string, string][];
  workflows: FactoryWorkflow[];
  onClose: () => void;
}) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const { canManageProject } = useWorkflowPermissions(project);
  const roads = useFollowed(Object.fromEntries(repos.map((r) => [r.resource.id, r.roads])) as Record<string, ReleaseRoad[]>);
  const settings = useFollowed(stored);
  const save = useSaveDelivery(project.id);
  const update = useUpdateProjectResource(wsId, project.id);
  const saving = useRef(false);
  const stillOpen = useStillOpen();
  const [failed, setFailed] = useState<unknown>(null);
  const [chosen, setChosen] = useState("");
  const repo = repos.find((r) => r.resource.id === chosen) ?? repos[0]!;
  const mine = roads.value[repo.resource.id] ?? [];

  const versionWorkflow =
    workflows.find((w) => w.id === (settings.value.studio || project.workflow_id)) ?? (defaultWorkflow(workflows) as FactoryWorkflow | undefined);
  const steps = (versionWorkflow?.steps ?? []).map((s) => s.status_key).filter((key) => !ASIDE.includes(key));
  const lanes = versionWorkflow?.lanes ?? [];
  const problem = Object.values(roads.value).flat().map(roadProblem).find(Boolean) ?? null;
  const readOnly = !canManageProject;
  const busy = save.isPending || update.isPending;
  const dirty = roads.dirty || settings.dirty;

  const setRoads = (next: ReleaseRoad[]) => roads.set((all) => ({ ...all, [repo.resource.id]: next }));

  const submit = async () => {
    if (saving.current || readOnly || problem || !dirty) return;
    saving.current = true;
    setFailed(null);
    try {
      // The studio first: the server checks a road's steps against it.
      if (settings.dirty) {
        await save.mutateAsync({ version_workflow_id: settings.value.studio || null, reopen_forbidden: settings.value.reopenForbidden });
      }
      for (const { resource, roads: before } of repos) {
        const next = roads.value[resource.id] ?? [];
        if (JSON.stringify(next) === JSON.stringify(before)) continue;
        await update.mutateAsync({ resourceId: resource.id, data: { resource_ref: refWithRoads(resource.resource_ref, next) } });
      }
      onClose();
    } catch (error) {
      if (stillOpen.current) setFailed(error);
      else toast.error(t(($) => $.roads.failed));
    } finally {
      saving.current = false;
    }
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1">
        {readOnly && (
          <p role="status" className="text-label text-muted-foreground">
            {t(($) => $.roads.read_only)}
          </p>
        )}
        {(roads.changed || settings.changed) && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-label text-warning">
            {t(($) => $.roads.changed)}
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                roads.takeTheirs();
                settings.takeTheirs();
              }}
            >
              {t(($) => $.roads.take_theirs)}
            </Button>
          </p>
        )}
        {repos.length > 1 && (
          <FactorySelect
            className="w-full"
            label={t(($) => $.version.repository)}
            value={repo.resource.id}
            onChange={setChosen}
            options={repos.map((r) => ({ value: r.resource.id, label: r.repo }))}
          />
        )}
        <Repository repo={repo.repo} roads={mine} steps={steps} workflow={versionWorkflow} lanes={lanes} readOnly={readOnly || busy} onChange={setRoads} />
        <fieldset disabled={readOnly || busy} className="flex flex-col gap-3 rounded-card border p-3">
          <legend className="px-1 text-label font-semibold">{t(($) => $.roads.project)}</legend>
          <label className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-label">
            <span>{t(($) => $.roads.studio)}</span>
            <FactorySelect
              label={t(($) => $.roads.studio)}
              value={settings.value.studio}
              disabled={readOnly || busy}
              onChange={(studio) => settings.set((s) => ({ ...s, studio }))}
              options={[{ value: "", label: t(($) => $.roads.own_workflow) }, ...studios.map(([value, label]) => ({ value, label }))]}
            />
          </label>
          <label className="flex min-w-0 items-center justify-between gap-2 text-label">
            <span>{t(($) => $.roads.reopen)}</span>
            <Switch
              aria-label={t(($) => $.roads.reopen)}
              checked={settings.value.reopenForbidden}
              disabled={readOnly || busy}
              onCheckedChange={(reopenForbidden) => settings.set((s) => ({ ...s, reopenForbidden }))}
            />
          </label>
        </fieldset>
        {problem && (
          <p role="alert" className="text-caption text-destructive">
            {t(($) => $.roads.problem[problem])}
          </p>
        )}
        {failed !== null && <Failure error={failed}>{t(($) => $.roads.failed)}</Failure>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t(($) => (readOnly ? $.close : $.cancel))}
        </Button>
        {!readOnly && (
          <Button type="submit" disabled={!dirty || !!problem || busy}>
            {t(($) => $.roads.save)}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

/** The ref with its roads. The release branch stays when a road still ends on it. */
export function refWithRoads(ref: unknown, roads: ReleaseRoad[]) {
  const { release_branch, ...rest } = ref as { url: string; release_branch?: string; release_roads?: unknown };
  const ends = roads.map((r) => r.branches.at(-1)!.branch);
  const passes = roads.flatMap((r) => r.branches.slice(0, -1).map((b) => b.branch));
  const publishing = ends.filter((end) => !passes.includes(end));
  const keep = release_branch && (roads.length === 0 || publishing.includes(release_branch));
  return { ...rest, ...(keep ? { release_branch } : {}), release_roads: roads };
}

function Repository({
  repo,
  roads,
  steps,
  workflow,
  lanes,
  readOnly,
  onChange,
}: {
  repo: string;
  roads: ReleaseRoad[];
  steps: string[];
  /** The workflow the steps are of. */
  workflow: FactoryWorkflow | undefined;
  lanes: { key: string; name: string }[];
  readOnly: boolean;
  onChange: (roads: ReleaseRoad[]) => void;
}) {
  const { t } = useT("delivery");
  const { listBranches } = usePlanHost();
  const names = useQuery({
    queryKey: ["delivery-branches", repo],
    queryFn: () => listBranches!(repo),
    enabled: !!listBranches,
    networkMode: "always",
    staleTime: 60_000,
  });
  const listId = useId();
  const known = names.data?.length ? names.data : null;
  const change = (index: number, road: ReleaseRoad) => onChange(roads.map((r, i) => (i === index ? road : r)));

  return (
    <div className="flex flex-col gap-3">
      {known && (
        <datalist id={listId}>
          {known.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}
      {!known && <p className="text-caption text-muted-foreground">{t(($) => $.roads.type_names)}</p>}
      {roads.length === 0 && <p className="text-label text-muted-foreground">{t(($) => $.roads.none)}</p>}
      {roads.map((road, index) => (
        <Road
          key={road.key}
          road={road}
          number={index + 1}
          advised={!!road.advised}
          steps={steps}
          workflow={workflow}
          lanes={lanes}
          known={known}
          listId={known ? listId : undefined}
          readOnly={readOnly}
          onChange={(next) => change(index, next)}
          onAdvise={(on) => onChange(roads.map((r, i) => ({ ...r, advised: i === index ? on || undefined : undefined })))}
          onRemove={() => onChange(roads.filter((_, i) => i !== index))}
        />
      ))}
      {!readOnly && roads.length < MAX_ROADS && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => onChange([...roads, { key: freeRoadKey(roads), branches: [{ branch: roads[0]?.branches[0]?.branch ?? "" }, { branch: "" }] }])}
        >
          <Plus />
          {t(($) => $.roads.add_road)}
        </Button>
      )}
    </div>
  );
}

function Road({
  road,
  number,
  advised,
  steps,
  workflow,
  lanes,
  known,
  listId,
  readOnly,
  onChange,
  onAdvise,
  onRemove,
}: {
  road: ReleaseRoad;
  number: number;
  advised: boolean;
  steps: string[];
  /** The workflow the steps are of. */
  workflow: FactoryWorkflow | undefined;
  lanes: { key: string; name: string }[];
  known: string[] | null;
  listId?: string;
  readOnly: boolean;
  onChange: (road: ReleaseRoad) => void;
  onAdvise: (on: boolean) => void;
  onRemove: () => void;
}) {
  const { t } = useT("delivery");
  const stepName = useStepLabel(useWorkspaceId(), workflow);
  const last = road.branches.length - 1;
  const title = t(($) => $.roads.road_number, { number });
  const branch = (i: number, patch: Partial<RoadBranch>) => {
    const branches = road.branches.map((b, j) => (j === i ? { ...b, ...patch } : b));
    onChange({ ...road, branches });
  };
  const move = (i: number, by: number) => {
    const branches = [...road.branches];
    const [one] = branches.splice(i, 1);
    branches.splice(i + by, 0, one!);
    // Where the work gathers takes no step and is never optional; the end is never optional.
    onChange({
      ...road,
      branches: branches.map((b, j) => (j === 0 ? { branch: b.branch } : j === branches.length - 1 ? { ...b, optional: undefined } : b)),
    });
  };

  return (
    <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-2 rounded-card border p-3">
      <legend className="px-1 text-label font-semibold">{title}</legend>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Input
          aria-label={`${title}: ${t(($) => $.roads.name)}`}
          placeholder={t(($) => $.roads.name_placeholder)}
          maxLength={80}
          value={road.name ?? ""}
          onChange={(event) => onChange({ ...road, name: event.target.value || undefined })}
          className="h-8 min-w-40 flex-1"
        />
        <label className="flex items-center gap-1.5 text-caption">
          <Switch aria-label={`${title}: ${t(($) => $.version.advised)}`} checked={advised} disabled={readOnly} onCheckedChange={onAdvise} />
          {t(($) => $.version.advised)}
        </label>
        {lanes.length > 0 && (
          <FactorySelect
            label={`${title}: ${t(($) => $.pass.lane)}`}
            value={road.lane_key ?? ""}
            disabled={readOnly}
            onChange={(lane_key) => onChange({ ...road, lane_key: lane_key || undefined })}
            options={[{ value: "", label: `${t(($) => $.pass.lane)}: ${t(($) => $.pass.lane_any)}` }, ...lanes.map((l) => ({ value: l.key, label: l.name }))]}
          />
        )}
        {!readOnly && (
          <IconButton size="icon-sm" label={t(($) => $.roads.remove_road, { number })} onClick={onRemove}>
            <Trash2 />
          </IconButton>
        )}
      </div>
      <ol className="flex flex-col gap-1.5">
        {road.branches.map((b, i) => {
          const label = i === 0 ? t(($) => $.roads.gathers) : t(($) => $.roads.arrives, { number: i });
          const missing = !!known && !!b.branch && !known.includes(b.branch);
          return (
            <li key={i} className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="w-24 shrink-0 text-caption text-muted-foreground">{label}</span>
              <Input
                aria-label={`${title}: ${label}`}
                list={listId}
                value={b.branch}
                maxLength={255}
                onChange={(event) => branch(i, { branch: event.target.value.trim() })}
                className="h-8 min-w-32 flex-1 font-mono"
              />
              {i > 0 && (
                <Input
                  aria-label={`${title}: ${t(($) => $.roads.branch_name, { branch: b.branch || label })}`}
                  placeholder={t(($) => $.roads.branch_name_placeholder)}
                  maxLength={80}
                  value={b.name ?? ""}
                  onChange={(event) => branch(i, { name: event.target.value || undefined })}
                  className="h-8 w-28"
                />
              )}
              {i > 0 && (
                <FactorySelect
                  label={`${title}: ${t(($) => $.roads.step_at, { branch: b.branch || label })}`}
                  value={b.step ?? ""}
                  disabled={readOnly}
                  onChange={(step) => branch(i, { step: step || undefined })}
                  options={[
                    { value: "", label: t(($) => $.roads.no_step) },
                    // A step the workflow no longer has stays visible until it is changed.
                    ...[...steps, ...(b.step && !steps.includes(b.step) ? [b.step] : [])].map((key) => ({ value: key, label: stepName(key) })),
                  ]}
                />
              )}
              {i > 0 && i < last && (
                <label className="flex items-center gap-1.5 text-caption">
                  <Switch
                    aria-label={`${title}: ${t(($) => $.roads.optional_of, { branch: b.branch || label })}`}
                    checked={!!b.optional}
                    disabled={readOnly}
                    onCheckedChange={(optional) => branch(i, { optional: optional || undefined })}
                  />
                  {t(($) => $.roads.optional)}
                </label>
              )}
              {!readOnly && (
                <span className="flex shrink-0">
                  <IconButton size="icon-xs" label={t(($) => $.roads.up, { branch: b.branch || label })} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp />
                  </IconButton>
                  <IconButton size="icon-xs" label={t(($) => $.roads.down, { branch: b.branch || label })} disabled={i === last} onClick={() => move(i, 1)}>
                    <ArrowDown />
                  </IconButton>
                  <IconButton
                    size="icon-xs"
                    label={t(($) => $.roads.remove_branch, { branch: b.branch || label })}
                    disabled={road.branches.length <= 2}
                    onClick={() =>
                      onChange({
                        ...road,
                        branches: road.branches.filter((_, j) => j !== i).map((x, j, all) => (j === 0 ? { branch: x.branch } : j === all.length - 1 ? { ...x, optional: undefined } : x)),
                      })
                    }
                  >
                    <X />
                  </IconButton>
                </span>
              )}
              {missing && <span className="basis-full pl-26 text-caption text-warning">{t(($) => $.roads.unknown_branch)}</span>}
            </li>
          );
        })}
      </ol>
      {!readOnly && road.branches.length < MAX_ROAD_BRANCHES && (
        <Button type="button" size="xs" variant="ghost" className="self-start" onClick={() => onChange({ ...road, branches: [...road.branches, { branch: "" }] })}>
          <Plus />
          {t(($) => $.roads.add_branch)}
        </Button>
      )}
    </fieldset>
  );
}
