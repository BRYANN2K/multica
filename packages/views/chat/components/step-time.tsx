"use client";

import type { TraceCallStep } from "../../common/task-transcript/build-steps";
import { useLocale } from "../../i18n";
import { useDurationText } from "./run-view/run-text";

/** How long the tools of one row took, once all of them ended. */
export function spentOn(calls: readonly TraceCallStep[]): number | null {
  const starts = calls.map((call) => Date.parse(call.startedAt ?? ""));
  const ends = calls.map((call) => Date.parse(call.endedAt ?? ""));
  if (calls.length === 0 || [...starts, ...ends].some(Number.isNaN)) return null;
  const spent = Math.max(...ends) - Math.min(...starts);
  // Too short to say anything.
  return spent >= 100 ? spent : null;
}

/** "1.2 s" under a minute, the run's own words past it. */
export function StepTime({ ms }: { ms: number }) {
  const locale = useLocale();
  const long = useDurationText();
  const text =
    ms < 60_000
      ? new Intl.NumberFormat(locale, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: ms < 10_000 ? 1 : 0 }).format(ms / 1000)
      : long(ms);
  return <span className="self-start text-micro leading-5 whitespace-nowrap text-muted-foreground tabular-nums">{text}</span>;
}
