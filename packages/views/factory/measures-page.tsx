"use client";

/**
 * The home of numbers, under the factory header: what the work costs, where
 * its time goes and how good it is, for one period and the header's project.
 */

import { useFactoryUiStore } from "@multica/core/factory-ui";
import type { FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { DashboardPage } from "../dashboard";
import { useT } from "../i18n";
import { IssuePeekHost } from "../issues/components/issue-peek";
import { useRestoredScrollRef } from "../platform/scroll-restoration";
import { ResultsSections } from "../projects/components/scoreboard";
import { countText, durationText } from "./format";
import { measuresOf } from "./measures";
import { FactorySelect } from "./select";
import { StepGlyph } from "./step-glyph";
import { useFactoryLive, useFactoryModel, useFactoryNames } from "./use-factory";

const PERIODS = [1, 7, 30, 90] as const;
const SCROLL_KEY = "factory-measures";

/** How long each step takes, the slowest one the full bar. */
function StepTimes({ workflow, projectId, days, onStep }: { workflow: FactoryWorkflow; projectId?: string; days: number; onStep: (stepKey: string) => void }) {
  const { t, i18n } = useT("factory");
  const locale = i18n.language;
  const names = useFactoryNames(workflow);
  const model = useFactoryModel(workflow);
  const live = useFactoryLive(workflow, { projectId, days });
  const measures = measuresOf(model, live.data);
  const { total, longestWait, mostReturns } = measures;

  return (
    <section aria-label={t(($) => $.measures.time_title)} className="flex flex-col gap-2">
      <h2 className="text-title-sm font-semibold">{t(($) => $.measures.time_title)}</h2>
      {!live.data ? (
        live.isError ? (
          <div role="alert" className="flex items-center gap-2 text-body text-muted-foreground">
            {t(($) => $.map.error_title)}
            <Button size="xs" variant="outline" onClick={live.refetch}>{t(($) => $.map.retry)}</Button>
          </div>
        ) : (
          <div role="status" className="flex justify-center py-6">
            <Spinner className="size-4" aria-label={t(($) => $.sheet.loading)} />
          </div>
        )
      ) : live.partial ? (
        <p role="status" className="text-body">
          <strong className="font-semibold">{t(($) => $.measures.unsupported_title)}.</strong> {t(($) => $.measures.unsupported_description)}
        </p>
      ) : (
        <>
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-body">
            {total === null ? (
              <span className="text-muted-foreground">{t(($) => $.sheet.no_times)}</span>
            ) : (
              <>
                <span>
                  {t(($) => $.measures.total)} <strong className="tabular-nums">{durationText(total, locale)}</strong>
                  {measures.waiting > 0 && ` · ${t(($) => $.measures.of_which_waiting)} ${durationText(measures.waiting, locale)}`}
                </span>
                {longestWait && <span>{t(($) => $.measures.longest_wait)} : <strong>{names.statusOf(longestWait.key).name}</strong></span>}
                {mostReturns && <span>{t(($) => $.measures.most_returns)} : <strong>{names.statusOf(mostReturns.key).name}</strong></span>}
              </>
            )}
          </p>
          <ul className="overflow-hidden rounded-card border bg-card shadow-surface">
            {[...measures.steps.values()].map((step) => {
              const status = names.statusOf(step.key);
              const note = [
                step.passages ? t(($) => $.measures.passed, { count: step.passages }) : "",
                step.returns ? t(($) => $.measures.returns_share, { returns: countText(step.returns, locale), passages: countText(step.passages, locale) }) : "",
                step.waits ? t(($) => $.measures.waits_now, { count: step.waits }) : "",
              ].filter(Boolean).join(" · ");
              return (
                <li key={step.key} className="border-b border-surface-border/60 last:border-b-0">
                  <button type="button" onClick={() => onStep(step.key)} className="grid w-full grid-cols-[minmax(0,14rem)_minmax(3rem,1fr)_5rem] items-center gap-x-3 px-3 py-1.5 text-left hover:bg-accent/50 @4xl/measures:grid-cols-[minmax(0,14rem)_minmax(3rem,1fr)_5rem_minmax(0,18rem)]">
                    <span className="flex min-w-0 items-center gap-2 text-body">
                      <StepGlyph statusKey={step.key} status={status} size="sm" />
                      <span dir="auto" className="truncate" title={status.name}>{status.name}</span>
                    </span>
                    <span aria-hidden className="h-2.5">
                      <span
                        className={cn("block h-full rounded-r-sm", step.share > 0 && "min-w-px", step.person ? "bg-warning" : "bg-chart-1")}
                        style={{ width: `${step.share * 100}%` }}
                      />
                    </span>
                    <span className="text-right text-body tabular-nums" title={step.seconds === null ? t(($) => $.measures.no_data) : undefined}>
                      {step.seconds === null ? "–" : durationText(step.seconds, locale)}
                    </span>
                    <span className="col-span-3 truncate text-caption text-muted-foreground @4xl/measures:col-span-1">{note}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

export function MeasuresPage({
  workflow,
  projectId,
  onStep,
}: {
  /** Undefined under "All factories": steps belong to one factory. */
  workflow: FactoryWorkflow | undefined;
  projectId?: string;
  onStep: (stepKey: string) => void;
}) {
  const { t } = useT("factory");
  const days = useFactoryUiStore((s) => s.days);
  const setDays = useFactoryUiStore((s) => s.setDays);
  const period = (PERIODS as readonly number[]).includes(days) ? (days as (typeof PERIODS)[number]) : 30;
  const scroll = useRestoredScrollRef(SCROLL_KEY);

  return (
    <IssuePeekHost>
      <div ref={scroll} data-tab-scroll-root={SCROLL_KEY} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="@container/measures mx-auto flex w-full max-w-5xl flex-col gap-10 px-5 py-5">
          <label className="flex items-center gap-2 text-caption">
            <span className="text-muted-foreground">{t(($) => $.measures.period)}</span>
            <FactorySelect
              label={t(($) => $.measures.period)}
              value={String(period)}
              onChange={(value) => setDays(Number(value))}
              options={PERIODS.map((n) => ({ value: String(n), label: t(($) => $.measures.days, { count: n }) }))}
            />
          </label>
          <DashboardPage embedded={{ days: period, projectId: projectId ?? null, title: t(($) => $.measures.cost_title) }} />
          {workflow ? (
            <StepTimes workflow={workflow} projectId={projectId} days={period} onStep={onStep} />
          ) : (
            <p className="text-body text-muted-foreground">{t(($) => $.measures.pick_factory)}</p>
          )}
          <ResultsSections days={period} projectId={projectId} />
        </div>
      </div>
    </IssuePeekHost>
  );
}
