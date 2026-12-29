"use client";

import type { ReactNode } from "react";
import { RefreshCw, Settings } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { TIME_KINDS, type Counted, type Period } from "@multica/core/projects/scoreboard";
import { SegmentedToggle } from "../../../common/segmented-toggle";
import { useLocale, useT } from "../../../i18n";
import { IssuePeekHost } from "../../../issues/components/issue-peek";
import { PageHeader } from "../../../layout/page-header";
import { AppLink } from "../../../navigation";
import { CardLink } from "../plan/card-link";
import { usePlanHost } from "../plan/plan-host";
import { useTrainRuns } from "../plan/train";
import { useScoreboard, type Scoreboard } from "./use-scoreboard";

const WEEKS = [4, 8, 26] as const;
const HOUR_MS = 3_600_000;

function useNumbers() {
  const locale = useLocale();
  const hours = new Intl.NumberFormat(locale, { style: "unit", unit: "hour", unitDisplay: "short", maximumFractionDigits: 1 });
  const minutes = new Intl.NumberFormat(locale, { style: "unit", unit: "minute", unitDisplay: "short", maximumFractionDigits: 0 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  return {
    time: (ms: number) => (ms < HOUR_MS ? minutes.format(ms / 60_000) : hours.format(ms / HOUR_MS)),
    percent: (part: number, of: number) => percent.format(part / of),
    day: (at: number) => day.format(at),
  };
}

/** A number that opens the cards it counts. */
function Count({ of, label, cards, children }: { of: Counted<unknown>; label: string; cards: Scoreboard["cards"]; children: ReactNode }) {
  const { t } = useT("plan");
  if (of.cards.length === 0) return <span className="px-1">{children}</span>;
  return (
    <Popover>
      <PopoverTrigger
        render={<button type="button" />}
        className="rounded-sm px-1 underline decoration-border decoration-1 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-ring"
      >
        {children}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-0 p-0">
        <div className="border-b px-3 py-2">
          <PopoverTitle className="text-label font-medium">{label}</PopoverTitle>
          <p className="text-caption text-muted-foreground">{t(($) => $.score.cards, { count: of.cards.length })}</p>
        </div>
        <ul className="max-h-72 overflow-y-auto p-1">
          {of.cards.map((id) => {
            const card = cards.get(id);
            return card ? (
              <li key={id} className="relative flex gap-2 rounded-md px-2 py-1 text-label hover:bg-accent">
                <span className="shrink-0 tabular-nums text-muted-foreground">{card.identifier}</span>
                <CardLink card={card} className="min-w-0 truncate after:absolute after:inset-0">
                  {card.title}
                </CardLink>
              </li>
            ) : null;
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

const NONE = "–";
const CELL = "px-3 py-1.5 text-right tabular-nums whitespace-nowrap";
const HEAD = "px-3 py-2 text-right align-bottom font-normal text-muted-foreground";

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div>
        <h2 className="text-body font-medium">{title}</h2>
        {hint ? <p className="text-label text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function WeekRow({ period, name, cards, strong = false }: { period: Period; name: string; cards: Scoreboard["cards"]; strong?: boolean }) {
  const { t } = useT("plan");
  const { time, percent } = useNumbers();
  const { checked, held, criteria, notProven, delivery, nobody } = period;
  return (
    <tr className={cn("border-t", strong && "font-medium")}>
      <th scope="row" className="px-3 py-1.5 text-left font-[inherit] whitespace-nowrap">
        {name}
      </th>
      <td className={CELL}>
        {checked.value === 0 ? (
          NONE
        ) : (
          <>
            <Count of={held} label={t(($) => $.score.held)} cards={cards}>
              {held.value}
            </Count>
            <span className="text-muted-foreground"> / </span>
            <Count of={checked} label={t(($) => $.score.checked)} cards={cards}>
              {checked.value}
            </Count>
          </>
        )}
      </td>
      <td className={CELL}>
        {criteria.value === 0 ? (
          NONE
        ) : (
          <>
            <Count of={notProven} label={t(($) => $.score.not_proven)} cards={cards}>
              {notProven.value}
            </Count>
            <span className="text-muted-foreground"> / </span>
            <Count of={criteria} label={t(($) => $.score.criteria)} cards={cards}>
              {criteria.value}
            </Count>
            <span className="ml-1 inline-block w-10 text-muted-foreground">{percent(notProven.value, criteria.value)}</span>
          </>
        )}
      </td>
      <td className={CELL}>
        {delivery.value === null ? (
          NONE
        ) : (
          <Count of={delivery} label={t(($) => $.score.delivery)} cards={cards}>
            {time(delivery.value)}
          </Count>
        )}
      </td>
      <td className={CELL}>
        <Count of={nobody} label={t(($) => $.score.nobody)} cards={cards}>
          {nobody.value}
        </Count>
      </td>
    </tr>
  );
}

function Weeks({ board }: { board: Scoreboard }) {
  const { t } = useT("plan");
  const { day } = useNumbers();
  const minutes = usePlanStore((s) => s.settings.nobodyAfterMinutes);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-xl text-label">
        <thead>
          <tr>
            <th scope="col" className={cn(HEAD, "text-left")}>
              {t(($) => $.score.week)}
            </th>
            <th scope="col" className={HEAD}>{t(($) => $.score.held)}</th>
            <th scope="col" className={HEAD}>{t(($) => $.score.not_proven)}</th>
            <th scope="col" className={HEAD}>{t(($) => $.score.delivery)}</th>
            <th scope="col" className={HEAD}>{t(($) => $.score.nobody_over, { count: minutes })}</th>
          </tr>
        </thead>
        <tbody>
          <WeekRow strong period={board.whole} name={t(($) => $.score.all)} cards={board.cards} />
          {board.weeks.map((week) => (
            <WeekRow key={week.from} period={week} name={t(($) => $.score.week_of, { day: day(week.from) })} cards={board.cards} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One bar per use of the time. Only the one that is a loss stands out. */
function Time({ board }: { board: Scoreboard }) {
  const { t } = useT("plan");
  const { time, percent } = useNumbers();
  const parts = TIME_KINDS.map((kind) => ({ kind, of: board.whole.time[kind] }));
  const total = parts.reduce((sum, { of }) => sum + of.value, 0);
  const most = Math.max(...parts.map(({ of }) => of.value));
  if (total === 0) return null;
  return (
    <Section title={t(($) => $.score.time)} hint={t(($) => $.score.time_hint)}>
      <ul className="grid grid-cols-[max-content_minmax(0,1fr)_max-content_max-content] items-center gap-x-3 gap-y-1 rounded-lg border p-3 text-label">
        {parts.map(({ kind, of }) => {
          const label = t(($) => $.score.kind[kind]);
          return (
            <li key={kind} className="col-span-4 grid min-h-6 grid-cols-subgrid items-center">
              <span>{label}</span>
              <span aria-hidden className="h-2.5">
                <span
                  className={cn("block h-full rounded-r-sm", of.value > 0 && "min-w-px", kind === "nobody" ? "bg-warning" : "bg-chart-1")}
                  style={{ width: `${(100 * of.value) / most}%` }}
                />
              </span>
              <span className="text-right tabular-nums">
                <Count of={of} label={label} cards={board.cards}>
                  {time(of.value)}
                </Count>
              </span>
              <span className="w-10 text-right tabular-nums text-muted-foreground">{percent(of.value, total)}</span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Models({ board }: { board: Scoreboard }) {
  const { t } = useT("plan");
  const { time, percent } = useNumbers();
  const enough = usePlanStore((s) => s.settings.modelChecks);
  if (board.models.length === 0) return null;
  return (
    <Section title={t(($) => $.score.models)} hint={t(($) => $.score.models_hint, { count: enough })}>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-md text-label">
          <thead>
            <tr>
              <th scope="col" className={cn(HEAD, "text-left")}>{t(($) => $.score.model)}</th>
              <th scope="col" className={HEAD}>{t(($) => $.score.checked)}</th>
              <th scope="col" className={HEAD}>{t(($) => $.score.held)}</th>
              <th scope="col" className={HEAD}>{t(($) => $.score.run)}</th>
            </tr>
          </thead>
          <tbody>
            {board.models.map(({ model, checks, held, run, comparable }) => (
              <tr key={model} className="border-t">
                <th scope="row" className="px-3 py-1.5 text-left font-normal">{model}</th>
                <td className={CELL}>
                  <Count of={checks} label={model} cards={board.cards}>
                    {checks.value}
                  </Count>
                </td>
                {comparable ? (
                  <>
                    <td className={CELL}>
                      <Count of={held} label={model} cards={board.cards}>
                        {percent(held.value, checks.value)}
                      </Count>
                    </td>
                    <td className={CELL}>{run === null ? NONE : time(run)}</td>
                  </>
                ) : (
                  <td colSpan={2} className={cn(CELL, "text-muted-foreground")}>
                    {t(($) => $.score.too_few, { count: enough - checks.value })}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/** What the merge trains gave. Only the app that ran them knows. */
function MergeTrains() {
  const { t } = useT("plan");
  const { time, day } = useNumbers();
  const runs = useTrainRuns(usePlanHost().train).filter((run) => run.endedAt !== null);
  if (runs.length === 0) return null;
  return (
    <Section title={t(($) => $.score.trains)} hint={t(($) => $.score.trains_hint)}>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-md text-label">
          <thead>
            <tr>
              <th scope="col" className={cn(HEAD, "text-left")}>{t(($) => $.score.train_day)}</th>
              <th scope="col" className={HEAD}>{t(($) => $.score.train_merged)}</th>
              <th scope="col" className={HEAD}>{t(($) => $.score.train_time)}</th>
              <th scope="col" className={HEAD}>{t(($) => $.score.train_rounds)}</th>
            </tr>
          </thead>
          <tbody>
            {runs.map(({ id, startedAt, endedAt, cars, rounds, target }) => (
              <tr key={id} className="border-t">
                <th scope="row" className="px-3 py-1.5 text-left font-normal">
                  {day(startedAt)} <span className="text-muted-foreground">{target}</span>
                </th>
                <td className={CELL}>
                  {cars.filter(({ state }) => state === "merged").length}
                  <span className="text-muted-foreground"> / {cars.length}</span>
                </td>
                <td className={CELL}>{time(endedAt! - startedAt)}</td>
                <td className={CELL}>{rounds}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/** What the work gives, counted on the cards. None of it is sent to an agent. */
export function ResultsPage() {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  const weeks = usePlanStore((s) => s.settings.resultWeeks);
  const change = usePlanStore((s) => s.changeSettings);
  const { board, failed, fetching, retry, refresh } = useScoreboard(useWorkspaceId());
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <PageHeader>
        <h1 className="min-w-0 flex-1 truncate text-label font-medium">{t(($) => $.score.title)}</h1>
        <SegmentedToggle
          value={String(weeks)}
          onChange={(count) => change({ resultWeeks: Number(count) })}
          buttonClassName="h-6 px-2 text-caption whitespace-nowrap"
          options={WEEKS.map((count) => [String(count), t(($) => $.score.weeks, { count })])}
        />
        <Button size="icon-sm" variant="ghost" aria-label={t(($) => $.score.refresh)} onClick={refresh} disabled={fetching}>
          <RefreshCw className={fetching ? "animate-spin motion-reduce:animate-none" : undefined} />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t(($) => $.settings.open)}
          render={<AppLink href={`${paths.settings()}?tab=plan`} />}
          nativeButton={false}
        >
          <Settings />
        </Button>
      </PageHeader>
      <IssuePeekHost>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {failed ? (
            <div role="alert" className="flex flex-col items-center gap-2 p-10 text-label text-muted-foreground">
              {t(($) => $.score.failed)}
              <Button size="sm" variant="outline" onClick={retry}>
                {t(($) => $.retry)}
              </Button>
            </div>
          ) : !board ? (
            <div role="status" className="flex items-center justify-center gap-2 p-10 text-label text-muted-foreground">
              <Spinner className="size-4" />
              {t(($) => $.score.reading)}
            </div>
          ) : board.weeks.length === 0 ? (
            <p className="p-10 text-center text-label text-muted-foreground">{t(($) => $.score.empty)}</p>
          ) : (
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 p-6">
              <Section title={t(($) => $.score.by_week)} hint={t(($) => $.score.by_week_hint)}>
                <Weeks board={board} />
              </Section>
              <Time board={board} />
              <Models board={board} />
              <MergeTrains />
            </div>
          )}
        </div>
      </IssuePeekHost>
    </div>
  );
}
