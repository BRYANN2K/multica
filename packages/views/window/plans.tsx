"use client";

// What is left of each plan: rings for a top bar and a chip for a message box.
// Both read the stored rate-limit reports; nothing here measures anything.

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { parseModelFallbacks, runtimeSupportsModelFallback } from "@multica/core/agents";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspacePaths } from "@multica/core/paths";
import { providerDisplayName } from "@multica/core/runtimes";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import { tightestRateLimitWindow, type RateLimitWindowView } from "@multica/core/runtimes/rate-limits";
import type { Agent, AgentRuntime, RuntimeRateLimits } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Gauge } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useViewingTimezone } from "../common/use-viewing-timezone";
import { useT, useTimeAgo } from "../i18n";
import { AppLink } from "../navigation";
import { ProviderLogo } from "../runtimes/components/provider-logo";
import {
  useMinuteTick,
  useRateLimitText,
} from "../runtimes/components/rate-limit-section";
import { buildPlans, isLow, orderPlans, tightestPlan, type Plan } from "./plan-model";
import { SIDE_FOCUS } from "./side-styles";

const NO_RUNTIMES: AgentRuntime[] = [];
const NO_REPORTS: Record<string, RuntimeRateLimits> = {};
const NO_AGENTS: Agent[] = [];

function usePlanData(wsId: string, guest: boolean) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const now = useMinuteTick();
  const list = useQuery({ ...runtimeListOptions(wsId), enabled: !guest });
  const runtimes = (!guest && list.data) || NO_RUNTIMES;
  const enabled = !guest && runtimes.length > 0;
  const limits = useQuery({ ...workspaceRuntimeRateLimitsOptions(wsId), enabled });
  const agents = useQuery({ ...agentListOptions(wsId), enabled }).data ?? NO_AGENTS;
  return {
    userId,
    now,
    runtimes,
    agents,
    reports: limits.data?.rate_limits ?? NO_REPORTS,
    pending: limits.isPending,
    failed: limits.isError && !limits.data,
  };
}

function usePlanValue() {
  const { t } = useT("window");
  const { t: runtime } = useT("runtimes");
  return (plan: Plan) =>
    plan.partial ? runtime(($) => $.rate_limits.partial_limit)
      : plan.remaining !== undefined ? runtime(($) => $.rate_limits.remaining, { pct: Math.round(plan.remaining) })
        : t(($) => $.plans.unknown);
}

function Ring({ plan }: { plan: Plan }) {
  const share = plan.remaining;
  return (
    <span aria-hidden className="relative grid size-7 place-items-center">
      <svg viewBox="0 0 28 28" className="absolute inset-0 -rotate-90 fill-none" strokeWidth={2}>
        <circle cx={14} cy={14} r={12} className="stroke-foreground/15" strokeDasharray={share === undefined ? "3 3" : undefined} />
        {share !== undefined && share > 0 && (
          <circle
            data-slot="plan-ring-fill"
            cx={14} cy={14} r={12} pathLength={100} strokeDasharray={`${share} 100`} strokeLinecap="round"
            className={plan.low ? "stroke-warning" : "stroke-foreground/80"}
          />
        )}
      </svg>
      <ProviderLogo provider={plan.provider} className="size-3" />
      {plan.low && (
        <span data-slot="plan-ring-number" className="absolute -right-1 -bottom-1 rounded-full border border-warning bg-popover px-0.5 text-micro font-semibold text-warning tabular-nums">
          {Math.round(share!)}
        </span>
      )}
    </span>
  );
}

function WindowLine({ view }: { view: RateLimitWindowView }) {
  const { t, i18n } = useT("window");
  const text = useRateLimitText();
  const low = isLow(view.remaining);
  const minutes = view.window.window_minutes;
  // "5 hours" says more than "session", when the tool told how long it lasts.
  const label =
    view.window.kind === "session" && !view.window.label && minutes > 0 && minutes % 60 === 0
      ? t(($) => $.plans.hours, { count: minutes / 60 })
      : text.shortLabel(view.window);
  return (
    <div data-slot="plan-window" title={text.reset(view) ?? undefined} className="grid grid-cols-[minmax(3.875rem,auto)_minmax(0,1fr)_minmax(2.5rem,auto)] items-center gap-2.5 text-muted-foreground">
      <span className="max-w-32 truncate">{label}</span>
      <span aria-hidden className={cn("h-1 overflow-hidden rounded-full", view.remaining === undefined ? "border border-dashed border-foreground/25" : "bg-foreground/15")}>
        {view.remaining !== undefined && (
          <span className={cn("block h-full rounded-full", view.limited ? "bg-destructive" : low ? "bg-warning" : "bg-success")} style={{ width: `${view.remaining}%` }} />
        )}
      </span>
      <span className={cn("text-right font-semibold tabular-nums", view.limited ? "text-destructive" : low ? "text-warning" : "text-foreground")}>
        {view.remaining === undefined
          ? text.t(($) => $.rate_limits.unknown_title)
          : new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language, { style: "percent" }).format(Math.round(view.remaining) / 100)}
      </span>
    </div>
  );
}

/** What stands between two items of a plain list, in the person's language. */
const comma = (language: string) =>
  new Intl.ListFormat(language, { type: "unit", style: "short" }).formatToParts(["1", "2", "3"]).find((part) => part.type === "literal")?.value ?? ", ";

/** When the tightest window comes back: the hour today, the day within a week, else the date. */
function useReturn(now: number) {
  const { t, i18n } = useT("window");
  const timeZone = useViewingTimezone();
  return (view: RateLimitWindowView | undefined) => {
    if (!view?.window.resets_at || view.hasReset) return null;
    const at = new Date(view.window.resets_at);
    const said = (options: Intl.DateTimeFormatOptions, date: Date | number = at) =>
      new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { ...options, timeZone }).format(date);
    const time = said({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const day: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };
    if (said(day) === said(day, now)) return t(($) => $.plans.back_at, { time });
    if (at.getTime() - now < 6 * 24 * 60 * 60_000) {
      return t(($) => $.plans.back_on, { day: `${said({ weekday: "long" })} ${time}` });
    }
    return t(($) => $.plans.back_on, { day: said(day) });
  };
}

function PlanDetails({ plan, agents, failed, now }: { plan: Plan; agents: readonly Agent[]; failed: boolean; now: number }) {
  const { t, i18n } = useT("window");
  const text = useRateLimitText();
  const ago = useTimeAgo();
  const back = useReturn(now);
  const list = (names: string[]) => names.join(comma(i18n.resolvedLanguage ?? i18n.language));
  const drawing = plan.runtimes.flatMap((runtime) =>
    agents
      .filter((agent) => !agent.archived_at && agent.runtime_id === runtime.id)
      .map((agent) => ({ agent, runtime })),
  );
  // Only a backup the agent's machine will actually start when the quota runs out.
  const fallbacks = drawing.flatMap(({ agent, runtime }) => {
    const { rows, on } = parseModelFallbacks(agent.runtime_config);
    const row = rows[0];
    return row && on.quota && runtimeSupportsModelFallback(runtime)
      ? [{ agent, model: row.model || providerDisplayName(row.provider) }]
      : [];
  });
  const credits = plan.credits;
  const reason = plan.report?.unavailable;
  const facts = [
    back(tightestRateLimitWindow(plan.views.filter((view) => view.remaining !== undefined))),
    plan.report && t(($) => $.plans.seen, { ago: ago(plan.report!.observed_at) }),
    plan.machines > 1 && t(($) => $.plans.machines, { count: plan.machines }),
  ].filter((fact): fact is string => !!fact);

  return (
    <section aria-label={plan.name} className="grid gap-2 border-t px-4 py-2.5 first-of-type:border-t-0">
      <header className="flex items-center gap-2.5">
        <ProviderLogo provider={plan.provider} className="size-4 shrink-0" />
        <strong className="shrink-0 text-label font-semibold">{plan.name}</strong>
        {!plan.online && <span className="shrink-0 text-warning">{text.t(($) => $.health.offline.label)}</span>}
        <span className="ml-auto min-w-0 truncate text-muted-foreground">
          {drawing.length ? list(drawing.map((d) => d.agent.name)) : t(($) => $.plans.nobody)}
        </span>
      </header>
      {plan.views.map((view, index) => (
        <WindowLine key={index} view={view} />
      ))}
      {credits && (
        <p className="flex justify-between gap-2 text-muted-foreground">
          <span>{text.t(($) => $.rate_limits.credits)}</span>
          <span className="text-foreground tabular-nums">
            {credits.unlimited
              ? text.t(($) => $.rate_limits.credits_unlimited)
              : text.t(($) => $.rate_limits.credits_balance, { balance: text.creditBalance(credits.balance) })}
          </span>
        </p>
      )}
      {!plan.views.length && !credits && (
        <p className="text-muted-foreground">
          {failed ? t(($) => $.side.quota_error)
            : reason ? text.t(($) => $.rate_limits.unknown_reason[reason])
              : text.t(($) => $.rate_limits.empty_hint)}
        </p>
      )}
      {facts.length > 0 && <p className="text-muted-foreground first-letter:uppercase">{list(facts)}</p>}
      {(plan.low || plan.partial) && fallbacks.map(({ agent, model }) => (
        <p key={agent.id} className="break-words text-warning">
          {t(($) => $.plans.fallback, { agent: agent.name, model, plan: plan.name })}
        </p>
      ))}
    </section>
  );
}

function PlansContent({
  plans,
  agents,
  failed,
  now,
  onUsage,
}: {
  plans: Plan[];
  agents: readonly Agent[];
  failed: boolean;
  now: number;
  /** The link to the numbers was taken: the popover closes. */
  onUsage: () => void;
}) {
  const { t } = useT("window");
  const paths = useWorkspacePaths();
  const popup = useRef<HTMLDivElement>(null);
  return (
    // The popover itself takes the focus: on its only link, at the bottom, it would open scrolled down.
    <PopoverContent ref={popup} initialFocus={popup} tabIndex={-1} align="end" aria-label={t(($) => $.plans.title)} className="max-h-[calc(100vh-4rem)] w-93 max-w-[calc(100vw-2rem)] gap-0 overflow-y-auto p-0 text-caption">
      <p className="px-4 pt-3 pb-1 text-muted-foreground">{t(($) => $.plans.title)}</p>
      {plans.map((plan) => <PlanDetails key={plan.provider} plan={plan} agents={agents} failed={failed} now={now} />)}
      <div className="border-t p-1.5">
        <AppLink
          href={paths.usage()}
          onClick={onUsage}
          className={cn("flex h-8 items-center gap-2.5 rounded-md px-2.5 text-body text-foreground hover:bg-surface-hover", SIDE_FOCUS)}
        >
          <Gauge aria-hidden className="size-4" />
          {t(($) => $.studio.usage)}
        </AppLink>
      </div>
    </PopoverContent>
  );
}

/** One ring per plan of the viewer's own machines. Renders nothing without one. */
export function PlanRings({ wsId, guest = false }: { wsId: string; guest?: boolean }) {
  const { t } = useT("window");
  const value = usePlanValue();
  const { userId, now, runtimes, agents, reports, pending, failed } = usePlanData(wsId, guest);
  const plans = useMemo(() => orderPlans(buildPlans(runtimes, reports, userId, now), agents), [runtimes, reports, agents, userId, now]);
  const [open, setOpen] = useState(false);
  if (!plans.length || pending) return null;
  const tightest = tightestPlan(plans);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t(($) => $.plans.button, { list: plans.map((plan) => `${plan.name} ${value(plan)}`).join("; ") })}
        className={cn("flex h-8 shrink-0 items-center gap-1 rounded-lg px-1.5 hover:bg-surface-hover data-popup-open:bg-surface-hover", SIDE_FOCUS)}
      >
        {plans.map((plan) => (
          <span key={plan.provider} data-slot="plan-ring" data-plan={plan.provider} title={`${plan.name} ${value(plan)}`}
            // Where room is short, only the plan with the least left stays.
            className={cn(plan !== tightest && "max-xl:hidden")}>
            <Ring plan={plan} />
          </span>
        ))}
      </PopoverTrigger>
      <PlansContent plans={plans} agents={agents} failed={failed} now={now} onUsage={() => setOpen(false)} />
    </Popover>
  );
}

/** For a message box: the plan behind the runtime that will answer, and what is left of it. */
export function PlanChip({ wsId, runtimeId, guest = false }: { wsId: string; runtimeId: string; guest?: boolean }) {
  const value = usePlanValue();
  const { now, runtimes, agents, reports, pending, failed } = usePlanData(wsId, guest);
  const [open, setOpen] = useState(false);
  const answering = runtimes.find((runtime) => runtime.id === runtimeId);
  const plan = useMemo(
    () => answering && buildPlans(runtimes, reports, answering.owner_id, now)
      .find((candidate) => candidate.provider === answering.provider),
    [answering, runtimes, reports, now],
  );
  if (!plan || pending) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`${plan.name} ${value(plan)}`}
        className={cn("flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-caption hover:bg-surface-hover data-popup-open:bg-surface-hover", SIDE_FOCUS)}
      >
        <ProviderLogo provider={plan.provider} className="size-3 shrink-0" />
        <span className="truncate">{plan.name}</span>
        <span className={cn("shrink-0 text-muted-foreground tabular-nums", plan.low && "text-warning")}>{value(plan)}</span>
      </PopoverTrigger>
      <PlansContent plans={[plan]} agents={agents} failed={failed} now={now} onUsage={() => setOpen(false)} />
    </Popover>
  );
}
