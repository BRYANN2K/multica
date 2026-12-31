"use client";

/**
 * The factory as it runs: the live map, one step opened beside it, one task
 * followed through it, or what each step takes.
 */

import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useFactoryUiStore } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import type { FactoryTask, FactoryTaskState, FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "../i18n";
import { FactoryMap } from "./factory-map";
import { countText, durationText, hueOf, sinceSeconds } from "./format";
import { historyOf } from "./history";
import { measuresOf } from "./measures";
import { FactorySelect } from "./select";
import type { CardContext, MeasureInfo } from "./step-card";
import { StepSheet } from "./step-sheet";
import { TaskFollow, useFollowInfo } from "./task-follow";
import { START_KEY } from "./model";
import { useFactoryLive, useFactoryModel, useFactoryNames } from "./use-factory";
import { useFactoryUrl } from "./url";
import { useOnline } from "./use-online";
import { PANEL_OVERLAY_BELOW, useElementWidth } from "./use-width";

const PERIODS = [7, 30, 90];

function Notice({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  const { t } = useT("factory");
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-border bg-muted/40 px-5 py-1.5 text-caption">
      <span className="min-w-0 flex-1">{children}</span>
      {onRetry && <Button size="xs" variant="outline" onClick={onRetry}>{t(($) => $.map.retry)}</Button>}
    </div>
  );
}

export function MapScreen({ workflow, projectId }: { workflow: FactoryWorkflow; projectId?: string }) {
  const { t, i18n } = useT("factory");
  const locale = i18n.language;
  const wsId = useWorkspaceId();
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const url = useFactoryUrl();
  const online = useOnline();
  const names = useFactoryNames();
  const measuring = url.params.get("measures") === "1";
  const days = useFactoryUiStore((s) => s.days);
  const setDays = useFactoryUiStore((s) => s.setDays);
  const model = useFactoryModel(workflow);
  const live = useFactoryLive(workflow, { projectId, days });

  const taskId = url.params.get("task");
  const stepKey = url.params.get("step");
  const issue = useQuery({ ...issueDetailOptions(wsId, taskId ?? ""), enabled: !!taskId });
  const timeline = useQuery({ ...issueTimelineOptions(taskId ?? ""), enabled: !!taskId });
  const followed = taskId ? issue.data : undefined;
  const order = useMemo(() => workflow.steps.map((s) => s.status_key), [workflow.steps]);
  const history = useMemo(
    () => (followed && timeline.data ? historyOf(timeline.data as never, followed, order) : undefined),
    [followed, timeline.data, order],
  );
  const follow = useFollowInfo(model, followed, history, locale);

  const measures = useMemo(() => measuresOf(model, live.data), [model, live.data]);
  const measureCards = useMemo(() => {
    if (!measuring) return undefined;
    const out = new Map<string, MeasureInfo>();
    for (const step of measures.steps.values()) {
      const flag = step === measures.longestWait ? "wait" : step === measures.mostReturns ? "returns" : null;
      const note = [
        step.passages ? t(($) => $.measures.passed, { count: step.passages }) : t(($) => $.measures.no_data),
        step.returns ? t(($) => $.measures.returns_share, { returns: countText(step.returns, locale), passages: countText(step.passages, locale) }) : "",
        step.waits ? t(($) => $.measures.waits_now, { count: step.waits }) : "",
      ].filter(Boolean);
      out.set(step.key, { seconds: step.seconds, share: step.share, note: note.join(" · "), flag });
    }
    return out;
  }, [measuring, measures, t, locale]);

  const [setRoot, width] = useElementWidth();
  const overlay = width > 0 && width < PANEL_OVERLAY_BELOW;

  const open = useCallback((key: string) => url.go({ step: key, task: null }), [url]);
  const followTask = useCallback((task: FactoryTask) => url.go({ task: task.id, step: null }), [url]);
  const context = useMemo<CardContext>(
    () => ({
      mode: taskId ? "follow" : measuring ? "measures" : "live",
      locale,
      me,
      hueOfAgent: (id) => hueOf(names.agents.find((a) => a.id === id)),
      maxChips: 6,
      onOpen: open,
      onFollow: followTask,
      onToggleZone: () => {},
    }),
    [taskId, measuring, locale, me, names.agents, open, followTask],
  );

  const step = stepKey ? [...model.path, ...model.aside, ...(model.done ? [model.done] : [])].find((s) => s.key === stepKey) : undefined;
  const stepName = (key: string | null | undefined) => (key ? names.statusOf(key).name : "");
  const liveState: FactoryTaskState = (() => {
    if (!followed) return "idle";
    for (const s of live.data?.steps ?? []) {
      const found = s.tasks.find((task) => task.id === followed.id);
      if (found) return found.state;
    }
    return "idle";
  })();

  if (!live.data && live.isLoading)
    return (
      <div role="status" className="flex flex-1 items-center justify-center">
        <Spinner className="size-4" aria-label={t(($) => $.sheet.loading)} />
      </div>
    );

  const longest = measures.longestWait;
  const most = measures.mostReturns;

  return (
    <div ref={setRoot} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {!online && <Notice>{t(($) => $.map.offline)}</Notice>}
      {online && live.isError && (
        <Notice onRetry={live.refetch}>
          {t(($) => $.map.error_title)}. {t(($) => $.map.error_description)}
        </Notice>
      )}
      {live.partial && !measuring && <Notice>{t(($) => $.map.partial)}</Notice>}
      {taskId && followed && history && (
        <Notice>
          {t(($) => $.follow.path_of, { id: followed.identifier, step: stepName(followed.status), time: durationText(sinceSeconds(new Date(history.since).toISOString()), locale) })}
          {!follow.keys.includes(followed.status) && ` · ${t(($) => $.follow.off_path, { step: stepName(followed.status) })}`}
          <Button size="xs" variant="ghost" className="ml-2" onClick={() => url.go({ task: null })}>{t(($) => $.header.back_to_live)}</Button>
        </Notice>
      )}
      {taskId && issue.isError && (
        <Notice>
          {t(($) => $.follow.not_found)}
          <Button size="xs" variant="ghost" className="ml-2" onClick={() => url.swap({ task: null })}>{t(($) => $.header.back_to_live)}</Button>
        </Notice>
      )}
      {measuring && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-surface-border px-5 py-2 text-caption">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t(($) => $.measures.period)}</span>
            <FactorySelect
              label={t(($) => $.measures.period)}
              value={String(days)}
              onChange={(value) => setDays(Number(value))}
              options={PERIODS.map((n) => ({ value: String(n), label: t(($) => $.measures.days, { count: n }) }))}
            />
          </label>
          {live.partial ? (
            <span role="status">
              <strong className="font-semibold">{t(($) => $.measures.unsupported_title)}.</strong> {t(($) => $.measures.unsupported_description)}
            </span>
          ) : measures.total === null ? (
            <span className="text-muted-foreground">{t(($) => $.sheet.no_times)}</span>
          ) : (
            <>
              <span>
                {t(($) => $.measures.total)} <strong className="tabular-nums">{durationText(measures.total, locale)}</strong>
                {measures.waiting > 0 && ` · ${t(($) => $.measures.of_which_waiting)} ${durationText(measures.waiting, locale)}`}
              </span>
              {longest && <span>{t(($) => $.measures.longest_wait)} : <strong>{stepName(longest.key)}</strong> {durationText(longest.seconds ?? 0, locale)}</span>}
              {most && <span>{t(($) => $.measures.most_returns)} : <strong>{stepName(most.key)}</strong></span>}
            </>
          )}
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => url.go({ measures: null })}>{t(($) => $.header.back_to_live)}</Button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <FactoryMap
          name={workflow.name}
          model={model}
          live={live.data}
          context={context}
          selected={step?.key ?? null}
          follow={followed ? follow : undefined}
          measures={measureCards}
          footer={
            model.path.every((s) => s.key === START_KEY && s.step.handler.type === "none") ? (
              <div className="space-y-2 px-10 pb-6 text-center">
                <p className="text-title-sm font-semibold">{t(($) => $.map.empty_title)}</p>
                <p className="text-body text-muted-foreground">{t(($) => $.map.empty_description)}</p>
                <Button size="sm" onClick={() => url.go({ edit: "1" })}>{t(($) => $.header.edit)}</Button>
              </div>
            ) : undefined
          }
        />
        {taskId && followed && (
          <TaskFollow key={followed.id} model={model} issue={followed} history={history} state={liveState} locale={locale} overlay={overlay} onClose={() => url.go({ task: null })} />
        )}
        {step && !taskId && (
          <StepSheet
            key={step.key}
            workflow={workflow}
            model={model}
            step={step}
            live={live.data?.steps.find((s) => s.status_key === step.key)}
            projectId={projectId}
            locale={locale}
            me={me}
            overlay={overlay}
            onClose={() => url.go({ step: null })}
            onFollow={followTask}
          />
        )}
      </div>
    </div>
  );
}
