"use client";

import { useEffect, useRef, useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { api } from "@multica/core/api";
import { Virtuoso } from "react-virtuoso";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryStepLive, FactoryTask, FactoryTaskState, FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { Square } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { SegmentedToggle } from "../common/segmented-toggle";
import { useT } from "../i18n";
import { AppLink } from "../navigation";
import { countText, durationText, sinceSeconds } from "./format";
import { STATE_ORDER } from "./heap";
import { stateFill } from "./heap-view";
import type { FactoryModel, FactoryStepModel } from "./model";
import { FactorySelect } from "./select";
import { SidePanel, type PanelSide } from "./side-panel";
import { useWho } from "./step-card";
import { StepGlyph } from "./step-glyph";
import { useStepTasks, type StepFilters } from "./use-step-tasks";
import { useFactoryNames } from "./use-factory";

const ACTIVE_RUNS = ["queued", "dispatched", "running", "waiting_local_directory", "deferred"];

/** A task of the step: the row opens it, and its runs can be stopped from here. */
function TaskRow({ task, locale, runs }: { task: FactoryTask; locale: string; runs: readonly string[] }) {
  const { t } = useT("factory");
  const paths = useWorkspacePaths();
  const since = durationText(sinceSeconds(task.entered_at), locale);
  const stop = () =>
    void Promise.all(runs.map((run) => api.cancelTask(task.id, run))).then(
      () => toast.success(t(($) => $.sheet.stopped, { id: task.identifier })),
      () => toast.error(t(($) => $.sheet.stop_failed)),
    );
  return (
    <div className="flex items-center gap-1 border-b border-surface-border/60 pr-3 hover:bg-muted/40">
      <AppLink href={paths.issueDetail(task.identifier as never)} className="flex min-w-0 flex-1 items-start gap-2 py-2 pl-5 text-left">
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-xs" style={{ background: stateFill(task.state) }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body">
            <span className="mr-1.5 font-mono text-caption text-muted-foreground">{task.identifier}</span>
            {task.title}
          </span>
          <span className="block truncate text-caption text-muted-foreground">
            {[t(($) => $.state[task.state]), since && t(($) => $.sheet.since, { time: since }), task.returns > 0 && t(($) => $.sheet.returns_count, { count: task.returns })]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        {task.running_agent_id && <ActorAvatar actorType="agent" actorId={task.running_agent_id} size="xs" profileLink={false} />}
      </AppLink>
      {runs.length > 0 && (
        <Button variant="ghost" size="xs" className="shrink-0" onClick={stop}>
          <Square aria-hidden />
          {t(($) => $.sheet.stop)}
        </Button>
      )}
    </div>
  );
}

/** The rows to come, each as high as a task's, so that nothing jumps. */
function RowsLoading({ count, label }: { count: number; label: string }) {
  return (
    <div role="status" aria-label={label} className="h-full overflow-hidden">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} data-slot="step-task-loading" aria-hidden className="flex items-start gap-2 border-b border-surface-border/60 py-2 pr-3 pl-5">
          <Skeleton className="mt-1.5 size-2 shrink-0 rounded-xs" />
          <span className="min-w-0 flex-1">
            <span className="block text-body">
              <Skeleton className="inline-block h-3 w-3/4 align-middle" />
            </span>
            <span className="block text-caption">
              <Skeleton className="inline-block h-2.5 w-1/3 align-middle" />
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

function About({ step, live, model, locale, me }: { step: FactoryStepModel; live: FactoryStepLive | undefined; model: FactoryModel; locale: string; me: string | null }) {
  const { t } = useT("factory");
  const names = useFactoryNames();
  const who = useWho();
  const text = step.step.instructions.replace(/\{\{status:([^}]+)\}\}/g, (_, key) => (model.path.find((s) => s.key === key)?.status ?? names.statusOf(key)).name);
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-3 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  );
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-3 text-body">
      <section className="space-y-1.5">
        <h3 className="text-caption font-semibold">{t(($) => $.sheet.handler)}</h3>
        <p className="flex items-center gap-2">
          {step.actor && !step.actor.missing && <ActorAvatar actorType={step.actor.type} actorId={step.actor.id} size="sm" />}
          <span className={cn("min-w-0 truncate", step.actor?.missing && "text-destructive")}>{who(step, me)}</span>
        </p>
        {step.lanes.length > 0 && (
          <p className="text-caption text-muted-foreground">
            {t(($) => $.editor.lanes)} : {step.lanes.map((k) => model.lanes.find((l) => l.key === k)?.name).join(", ")}
          </p>
        )}
      </section>
      <section className="space-y-1.5">
        <h3 className="text-caption font-semibold">{t(($) => $.sheet.instructions)}</h3>
        <p className={cn("max-h-72 overflow-y-auto break-words whitespace-pre-wrap", !text && "text-muted-foreground")}>{text || t(($) => $.sheet.no_instructions)}</p>
      </section>
      <section className="space-y-1">
        <h3 className="text-caption font-semibold">{live && live.passages > 0 ? t(($) => $.sheet.window, { count: 30 }) : t(($) => $.sheet.median)}</h3>
        {live && live.passages > 0 ? (
          <dl>
            {row(t(($) => $.sheet.median), durationText(live.median_seconds, locale) || "-")}
            {row(t(($) => $.sheet.passages), countText(live.passages, locale))}
            {row(t(($) => $.sheet.returns), countText(live.returns, locale))}
          </dl>
        ) : (
          <p className="text-caption text-muted-foreground">{t(($) => $.sheet.no_times)}</p>
        )}
      </section>
    </div>
  );
}

export function StepSheet({
  workflow,
  model,
  step,
  live,
  projectId,
  locale,
  me,
  side,
  onClose,
  onFollow,
}: {
  workflow: FactoryWorkflow;
  model: FactoryModel;
  step: FactoryStepModel;
  live: FactoryStepLive | undefined;
  projectId?: string;
  locale: string;
  me: string | null;
  side: PanelSide;
  onClose: () => void;
  onFollow: (task: FactoryTask) => void;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const names = useFactoryNames();
  const [tab, setTab] = useState<"tasks" | "about">("tasks");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Omit<StepFilters, "q">>({ projectId });
  const runs = useQuery(agentTaskSnapshotOptions(wsId));
  const active = useMemo(() => {
    const byTask = new Map<string, string[]>();
    for (const run of runs.data ?? []) {
      if (!ACTIVE_RUNS.includes(run.status)) continue;
      byTask.set(run.issue_id, [...(byTask.get(run.issue_id) ?? []), run.id]);
    }
    return byTask;
  }, [runs.data]);
  const deferred = useDeferredValue(q);
  const query = useMemo(() => ({ ...filters, q: deferred.trim() || undefined }), [filters, deferred]);
  const projects = useQuery(projectListOptions(wsId));
  const list = useStepTasks(workflow, step.key, query, projects.data ?? [], model.defaultLane);
  const set = (patch: Partial<StepFilters>) => setFilters((now) => ({ ...now, ...patch }));
  // A task that leaves while the sheet is read would just vanish from under the eyes.
  const seen = useRef<{ query: typeof query; tasks: FactoryTask[] } | null>(null);
  const [left, setLeft] = useState<FactoryTask | null>(null);
  useEffect(() => {
    if (list.isLoading) return;
    const before = seen.current;
    seen.current = { query, tasks: list.tasks };
    if (!before || before.query !== query) return setLeft(null);
    const now = new Set(list.tasks.map((task) => task.id));
    // With more pages to read, a task out of sight may only have been pushed down.
    const gone = list.hasNextPage ? undefined : before.tasks.find((task) => !now.has(task.id));
    if (gone) setLeft(gone);
    else setLeft((was) => (was && now.has(was.id) ? null : was));
  }, [query, list.tasks, list.isLoading, list.hasNextPage]);

  return (
    <SidePanel
      label={t(($) => $.sheet.label, { name: step.status.name })}
      overlay
      side={side}
      onClose={onClose}
      header={
        <div className="flex items-center gap-3">
          <StepGlyph statusKey={step.key} status={step.status} />
          <h2 className="min-w-0 flex-1 truncate text-title-sm font-semibold" title={step.status.name}>{step.status.name}</h2>
          <span className="text-body text-muted-foreground tabular-nums">{countText(live?.total ?? 0, locale)}</span>
        </div>
      }
    >
      <div className="px-5 pb-2">
        <SegmentedToggle value={tab} onChange={setTab} options={[["tasks", t(($) => $.sheet.tasks)], ["about", t(($) => $.sheet.about)]]} />
      </div>
      {tab === "about" ? (
        <About step={step} live={live} model={model} locale={locale} me={me} />
      ) : (
        <>
          <div className="space-y-1.5 px-5 pb-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t(($) => $.sheet.search)} aria-label={t(($) => $.sheet.search)} className="h-8" />
            <div className="flex flex-wrap gap-1.5 *:min-w-28">
              <FactorySelect
                label={t(($) => $.sheet.state)}
                className="flex-1"
                value={filters.state ?? ""}
                onChange={(value) => set({ state: (value || undefined) as FactoryTaskState | undefined })}
                options={[{ value: "", label: t(($) => $.sheet.state) }, ...STATE_ORDER.map((state) => ({ value: state, label: t(($) => $.state[state]) }))]}
              />
              <FactorySelect
                label={t(($) => $.sheet.agent)}
                className="flex-1"
                value={filters.agentId ?? ""}
                onChange={(value) => set({ agentId: value || undefined })}
                options={[{ value: "", label: t(($) => $.sheet.agent) }, ...names.agents.filter((a) => !a.archived_at).map((a) => ({ value: a.id, label: a.name }))]}
              />
              {!projectId && (
                <FactorySelect
                  label={t(($) => $.sheet.project)}
                  className="flex-1"
                  value={filters.projectId ?? ""}
                  onChange={(value) => set({ projectId: value || undefined })}
                  options={[{ value: "", label: t(($) => $.sheet.project) }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.title }))]}
                />
              )}
              {model.lanes.length > 0 && (
                <FactorySelect
                  label={t(($) => $.sheet.lane)}
                  className="flex-1"
                  value={filters.laneKey ?? ""}
                  onChange={(value) => set({ laneKey: value || undefined })}
                  options={[{ value: "", label: t(($) => $.sheet.lane) }, ...model.lanes.map((l) => ({ value: l.key, label: l.name }))]}
                />
              )}
            </div>
          </div>
          {left && (
            <p role="status" className="flex shrink-0 flex-wrap items-center gap-x-2 border-y border-surface-border/60 bg-muted/40 px-5 py-1.5 text-caption">
              <span className="min-w-0">{t(($) => $.sheet.left, { id: left.identifier })}</span>
              <Button size="xs" variant="ghost" onClick={() => onFollow(left)}>{t(($) => $.sheet.follow)}</Button>
            </p>
          )}
          <div className="min-h-0 flex-1">
            {list.isLoading ? (
              <RowsLoading count={Math.min(live?.total ?? 6, 12)} label={t(($) => $.sheet.loading)} />
            ) : list.isError && list.tasks.length === 0 ? (
              <div role="alert" className="space-y-2 px-5 py-6 text-center text-body text-muted-foreground">
                <p>{t(($) => $.sheet.error)}</p>
                <Button size="sm" variant="outline" onClick={list.refetch}>{t(($) => $.map.retry)}</Button>
              </div>
            ) : list.tasks.length === 0 ? (
              <div className="space-y-2 px-5 py-8 text-center text-body text-muted-foreground">
                <p>{Object.values(query).some(Boolean) ? t(($) => $.sheet.none_match) : t(($) => $.sheet.empty)}</p>
                {list.hasNextPage && (
                  <Button size="sm" variant="outline" disabled={list.isFetchingNextPage} onClick={list.fetchNextPage}>{t(($) => $.sheet.more)}</Button>
                )}
              </div>
            ) : (
              <Virtuoso
                className="h-full"
                data={list.tasks}
                computeItemKey={(index, task) => task?.id ?? index}
                increaseViewportBy={200}
                endReached={() => list.hasNextPage && !list.isFetchingNextPage && list.fetchNextPage()}
                itemContent={(_, task) => task && <TaskRow task={task} locale={locale} runs={active.get(task.id) ?? []} />}
                components={{
                  Footer: () => (list.isFetchingNextPage ? <div className="flex justify-center py-2"><Spinner className="size-4" /></div> : null),
                }}
              />
            )}
          </div>
        </>
      )}
    </SidePanel>
  );
}
