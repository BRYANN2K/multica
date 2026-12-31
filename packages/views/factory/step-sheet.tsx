"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Virtuoso } from "react-virtuoso";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryStepLive, FactoryTask, FactoryTaskState, FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { SegmentedToggle } from "../common/segmented-toggle";
import { useT } from "../i18n";
import { countText, durationText, sinceSeconds } from "./format";
import { STATE_ORDER } from "./heap";
import { stateFill } from "./heap-view";
import type { FactoryModel, FactoryStepModel } from "./model";
import { SidePanel } from "./side-panel";
import { useWho } from "./step-card";
import { StepGlyph } from "./step-glyph";
import { TaskActions } from "./task-actions";
import { useStepTasks, type StepFilters } from "./use-step-tasks";
import { useFactoryNames } from "./use-factory";

const SELECT = "h-7 min-w-0 flex-1 rounded-md border border-surface-border bg-card px-1.5 text-caption text-foreground";

function TaskRow({
  task,
  locale,
  lanes,
  open,
  onToggle,
  onFollow,
}: {
  task: FactoryTask;
  locale: string;
  lanes: FactoryModel["lanes"];
  open: boolean;
  onToggle: () => void;
  onFollow: (task: FactoryTask) => void;
}) {
  const { t } = useT("factory");
  const since = durationText(sinceSeconds(task.entered_at), locale);
  return (
    <div className="border-b border-surface-border/60 px-5 py-2">
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full min-w-0 items-start gap-2 rounded-sm text-left">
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
      </button>
      {open && (
        <div className="pt-1.5 pl-4">
          <TaskActions task={task} lanes={lanes} onFollow={onFollow} />
        </div>
      )}
    </div>
  );
}

function About({ step, live, model, locale, me }: { step: FactoryStepModel; live: FactoryStepLive | undefined; model: FactoryModel; locale: string; me: string | null }) {
  const { t } = useT("factory");
  const names = useFactoryNames();
  const who = useWho();
  const text = step.step.instructions.replace(/\{\{status:([^}]+)\}\}/g, (_, key) => names.statusOf(key).name);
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
  overlay,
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
  overlay: boolean;
  onClose: () => void;
  onFollow: (task: FactoryTask) => void;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const names = useFactoryNames();
  const [tab, setTab] = useState<"tasks" | "about">("tasks");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Omit<StepFilters, "q">>({ projectId });
  const [openTask, setOpenTask] = useState<string | null>(null);
  const deferred = useDeferredValue(q);
  const query = useMemo(() => ({ ...filters, q: deferred.trim() || undefined }), [filters, deferred]);
  const projects = useQuery(projectListOptions(wsId));
  const list = useStepTasks(workflow, step.key, query, projects.data ?? [], model.defaultLane);
  const set = (patch: Partial<StepFilters>) => setFilters((now) => ({ ...now, ...patch }));

  return (
    <SidePanel
      label={t(($) => $.sheet.label, { name: step.status.name })}
      overlay={overlay}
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
            <div className="flex flex-wrap gap-1.5">
              <select aria-label={t(($) => $.sheet.state)} className={SELECT} value={filters.state ?? ""} onChange={(e) => set({ state: (e.target.value || undefined) as FactoryTaskState | undefined })}>
                <option value="">{t(($) => $.sheet.state)}</option>
                {STATE_ORDER.map((state) => (
                  <option key={state} value={state}>{t(($) => $.state[state])}</option>
                ))}
              </select>
              <select aria-label={t(($) => $.sheet.agent)} className={SELECT} value={filters.agentId ?? ""} onChange={(e) => set({ agentId: e.target.value || undefined })}>
                <option value="">{t(($) => $.sheet.agent)}</option>
                {names.agents.filter((a) => !a.archived_at).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
              {!projectId && (
                <select aria-label={t(($) => $.sheet.project)} className={SELECT} value={filters.projectId ?? ""} onChange={(e) => set({ projectId: e.target.value || undefined })}>
                  <option value="">{t(($) => $.sheet.project)}</option>
                  {(projects.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>{p.title}</option>
                  ))}
                </select>
              )}
              {model.lanes.length > 0 && (
                <select aria-label={t(($) => $.sheet.lane)} className={SELECT} value={filters.laneKey ?? ""} onChange={(e) => set({ laneKey: e.target.value || undefined })}>
                  <option value="">{t(($) => $.sheet.lane)}</option>
                  {model.lanes.map((l) => (
                    <option key={l.key} value={l.key}>{l.name}</option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <div className="min-h-0 flex-1">
            {list.isLoading ? (
              <div role="status" className="flex justify-center py-8"><Spinner className="size-4" aria-label={t(($) => $.sheet.loading)} /></div>
            ) : list.isError && list.tasks.length === 0 ? (
              <div role="alert" className="space-y-2 px-5 py-6 text-center text-body text-muted-foreground">
                <p>{t(($) => $.map.error_title)}</p>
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
                itemContent={(_, task) =>
                  task && (
                    <TaskRow
                      task={task}
                      locale={locale}
                      lanes={model.lanes}
                      open={openTask === task.id}
                      onToggle={() => setOpenTask((id) => (id === task.id ? null : task.id))}
                      onFollow={onFollow}
                    />
                  )
                }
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
