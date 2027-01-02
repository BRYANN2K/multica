// One plan per provider, read from the runtimes of one owner. Rate-limit reports
// carry no account identifier, so two machines of a provider cannot be told to
// be the same account or two: the most recent reading stands for both.

import { deriveRuntimeHealth, providerDisplayName } from "@multica/core/runtimes";
import {
  describeRateLimitWindow,
  hasActiveRateLimitCredits,
  orderRateLimitWindowViews,
  RATE_LIMIT_WARNING_PERCENT,
  runtimeReportsRateLimits,
  summarizeRateLimitViews,
  tightestRateLimitWindow,
  type RateLimitWindowView,
} from "@multica/core/runtimes/rate-limits";
import type { Agent, AgentRuntime, RuntimeRateLimits } from "@multica/core/types";
import { runtimeMachineId } from "../runtimes/components/runtime-machines";

export interface Plan {
  provider: string;
  name: string;
  /** The most recent reading: one with numbers when any exists. */
  report?: RuntimeRateLimits;
  views: RateLimitWindowView[];
  credits?: RuntimeRateLimits["credits"];
  /** Share left of the tightest window whose value is known. */
  remaining?: number;
  low: boolean;
  /** One model pool is used up while another still has quota. */
  partial: boolean;
  online: boolean;
  /** Machines that sent a reading with numbers. */
  machines: number;
  runtimes: AgentRuntime[];
}

/** At or under the share the quota bars already treat as running short. */
export const isLow = (remaining: number | undefined) =>
  remaining !== undefined && remaining <= 100 - RATE_LIMIT_WARNING_PERCENT;

const hasNumbers = (report: RuntimeRateLimits) =>
  report.windows.length > 0 || hasActiveRateLimitCredits(report.credits);

function latest(reports: RuntimeRateLimits[]): RuntimeRateLimits | undefined {
  const at = (report: RuntimeRateLimits) => Date.parse(report.observed_at) || 0;
  return reports.reduce<RuntimeRateLimits | undefined>(
    (best, report) => (!best || at(report) > at(best) ? report : best),
    undefined,
  );
}

export function buildPlans(
  runtimes: readonly AgentRuntime[],
  reports: Readonly<Record<string, RuntimeRateLimits>>,
  ownerId: string | null,
  now: number,
): Plan[] {
  const groups = new Map<string, AgentRuntime[]>();
  for (const runtime of runtimes) {
    if (runtime.owner_id !== ownerId) continue;
    const group = groups.get(runtime.provider);
    if (group) group.push(runtime);
    else groups.set(runtime.provider, [runtime]);
  }

  const plans: Plan[] = [];
  for (const [provider, group] of groups) {
    const own = group.flatMap((runtime) => {
      const report = reports[runtime.id];
      return report ? [{ runtime, report }] : [];
    });
    const measured = own.filter((entry) => hasNumbers(entry.report));
    const silent = own.filter((entry) => entry.report.unavailable);
    // A tool that neither reports nor can be asked is not a plan.
    if (!measured.length && !silent.length && !runtimeReportsRateLimits(provider)) continue;

    const report = latest((measured.length ? measured : silent).map((entry) => entry.report));
    const views = report
      ? orderRateLimitWindowViews(
          report.windows.map((window) => describeRateLimitWindow(window, report.observed_at, now)),
        )
      : [];
    const remaining = tightestRateLimitWindow(views.filter((v) => v.remaining !== undefined))?.remaining;
    plans.push({
      provider,
      name: providerDisplayName(provider),
      report,
      views,
      credits: report && hasActiveRateLimitCredits(report.credits) ? report.credits : undefined,
      remaining,
      low: isLow(remaining),
      partial: summarizeRateLimitViews(views)?.kind === "partial_limit",
      online: group.some((runtime) => deriveRuntimeHealth(runtime, now) === "online"),
      machines: new Set(measured.map((entry) => runtimeMachineId(entry.runtime))).size,
      runtimes: group,
    });
  }
  return plans.sort((a, b) => a.name.localeCompare(b.name));
}

/** In the order the agents that draw on them came; the plans nobody uses come last, by name. */
export function orderPlans(plans: readonly Plan[], agents: readonly Agent[]): Plan[] {
  const seats = agents
    .filter((agent) => !agent.archived_at)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((agent) => agent.runtime_id);
  const place = (plan: Plan) => {
    const at = seats.findIndex((id) => plan.runtimes.some((runtime) => runtime.id === id));
    return at < 0 ? seats.length : at;
  };
  return [...plans].sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name));
}

/** The plan with the least left; plans without a number come last. */
export function tightestPlan(plans: readonly Plan[]): Plan | undefined {
  return plans.reduce<Plan | undefined>(
    (best, plan) => (!best || (plan.remaining ?? Infinity) < (best.remaining ?? Infinity) ? plan : best),
    undefined,
  );
}
