"use client";

import { useState } from "react";
import { useWorkspacePaths } from "@multica/core/paths";
import { defaultStorage } from "@multica/core/platform";
import { summarizeRateLimitViews } from "@multica/core/runtimes/rate-limits";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { ChevronRight } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useDurationFormat } from "../common/duration";
import { useViewingTimezone } from "../common/use-viewing-timezone";
import { useT, useTimeAgo } from "../i18n";
import { AppLink } from "../navigation";
import { FILL_TONE, TEXT_TONE, useRateLimitText } from "../runtimes/components/rate-limit-section";
import { runtimeRowLabel } from "../runtimes/components/runtime-machines";
import { partitionRuntimeQuotas, type RuntimeQuotaEntry } from "../runtimes/components/runtime-quota-popover";
import { useMachineStatus } from "./side-pill";
import { SIDE_FOCUS, SIDE_ICON_BUTTON } from "./side-styles";

type Status = ReturnType<typeof useMachineStatus>;
const row = `flex h-7 w-full items-center gap-2 rounded-md px-2 text-caption hover:bg-surface-hover ${SIDE_FOCUS}`;
const arrow = "size-3.5 shrink-0 transition-transform duration-150 ease-ui-out group-aria-expanded:rotate-90 motion-reduce:transition-none";

function resetTime(entry: RuntimeQuotaEntry) {
  if (entry.tightest?.hasReset) return Infinity;
  const reset = Date.parse(entry.tightest?.window.resets_at ?? "");
  return Number.isFinite(reset) ? reset : Infinity;
}

function compareQuota(a: RuntimeQuotaEntry, b: RuntimeQuotaEntry) {
  return (a.tightest?.remaining ?? Infinity) - (b.tightest?.remaining ?? Infinity)
    || resetTime(a) - resetTime(b)
    || a.label.localeCompare(b.label)
    || a.runtime.id.localeCompare(b.runtime.id);
}

function QuotaRow({ entry }: { entry: RuntimeQuotaEntry }) {
  const [open, setOpen] = useState(false);
  const text = useRateLimitText();
  const { t } = text;
  const ago = useTimeAgo();
  const { i18n } = useT("window");
  const timeZone = useViewingTimezone();
  const { formatDuration } = useDurationFormat();
  const { views, rateLimits, label, online, tightest } = entry;
  const summary = summarizeRateLimitViews(views);
  const tone = summary?.tone ?? "normal";
  const remaining = tightest?.remaining;
  const credits = rateLimits.credits;
  const balance = credits?.unlimited ? t(($) => $.rate_limits.credits_unlimited)
    : credits?.balance ? t(($) => $.rate_limits.credits_balance, { balance: text.creditBalance(credits.balance) }) : null;
  const value = summary?.kind === "partial_limit" ? t(($) => $.rate_limits.partial_limit)
    : remaining !== undefined ? `${Math.round(remaining)}%`
    : (tightest && text.usageShort(tightest)) || balance || t(($) => $.rate_limits.unknown_title);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={[
          label, !online && t(($) => $.health.offline.label),
          remaining !== undefined && summary?.kind !== "partial_limit"
            ? t(($) => $.rate_limits.remaining, { pct: Math.round(remaining) }) : value,
        ].filter(Boolean).join(" ")}
        openOnHover
        delay={150}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setOpen(true); }}
        className={row}
      >
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        {!online && <span className="text-warning">{t(($) => $.health.offline.label)}</span>}
        {remaining !== undefined && summary?.kind !== "partial_limit" && (
          <span aria-hidden className="h-1 w-1/4 overflow-hidden rounded-full bg-foreground/10">
            <span className={cn("block h-full transition-[width] duration-200 ease-ui-out motion-reduce:transition-none", FILL_TONE[tone])} style={{ width: `${remaining}%` }} />
          </span>
        )}
        <span className={cn("max-w-1/2 truncate tabular-nums", TEXT_TONE[tone])}>{value}</span>
      </PopoverTrigger>
      <PopoverContent side="right" initialFocus={false} aria-label={label} className="max-h-80 overflow-y-auto text-caption">
        <strong className="break-words">{label}</strong>
        {views.map((view, index) => {
          const { window, remaining, resetsInMinutes } = view;
          const reset = resetsInMinutes !== undefined && window.resets_at
            ? new Date(window.resets_at).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short", timeZone }) : null;
          return (
            <div key={index}>
              <div className={cn("flex justify-between gap-2", TEXT_TONE[view.tone])}>
                <span className="min-w-0 break-words">{text.windowLabel(window)}
                  {window.window_minutes > 0 && ` · ${new Intl.NumberFormat(i18n.language, { style: "unit", unit: "minute", unitDisplay: "narrow" }).format(window.window_minutes)}`}
                </span>
                {remaining !== undefined && <span className="shrink-0">{t(($) => $.rate_limits.remaining, { pct: Math.round(remaining) })}</span>}
              </div>
              <span className="text-muted-foreground">{reset && resetsInMinutes !== undefined
                ? t(($) => $.rate_limits.resets_at, { time: reset }) + " · " + formatDuration(resetsInMinutes * 60_000)
                : text.reset(view)}</span>
            </div>
          );
        })}
        {balance && <span>{t(($) => $.rate_limits.credits)} · {balance}</span>}
        <span className="text-muted-foreground">{t(($) => $.rate_limits.updated, { ago: ago(rateLimits.observed_at) })}</span>
      </PopoverContent>
    </Popover>
  );
}

function MachineDock({ status, storageKey }: { status: Status; storageKey: string }) {
  const { machines, alert, userId, now, limits } = status;
  const { t } = useT("window");
  const { t: runtime } = useT("runtimes");
  const { t: common } = useT("common");
  const paths = useWorkspacePaths();
  const [open, setOpen] = useState(true);
  const [selected, setSelected] = useState(() => {
    try { return defaultStorage.getItem(storageKey); } catch { return null; }
  });
  const machine = machines.find((m) => m.key === selected) ?? machines[0]!;
  const reports = limits.data?.rate_limits ?? {};
  const partition = partitionRuntimeQuotas(machine.runtimes, reports, userId, now);
  const entries = [...partition.myOnline, ...partition.myOffline, ...partition.shared].sort(compareQuota);
  const measured = new Set(entries.map((entry) => entry.runtime.id));
  const unknown = machine.runtimes.filter((r) => r.status === "online" && !measured.has(r.id));
  const first = entries.find((entry) => entry.online && entry.tightest?.remaining !== undefined);
  const online = machine.onlineCount > 0;
  const warning = alert ?? (!online ? {
    href: paths.runtimeDetail(machine.id), label: t(($) => $.side.machine_offline, { machine: machine.title }),
  } : null);
  const error = status.list.isError || limits.isError;
  const heading = !open && first?.tightest
    ? `${first.label} · ${runtime(($) => $.rate_limits.remaining, { pct: Math.round(first.tightest.remaining!) })}`
    : t(($) => $.side.remaining);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mb-1 rounded-lg border bg-card text-caption">
      <div className="flex h-7 items-center gap-1 pr-2">
        <CollapsibleTrigger aria-label={runtime(($) => $.rate_limits.rail_trigger)} className={cn("group", SIDE_ICON_BUTTON)}>
          <ChevronRight aria-hidden className={arrow} />
        </CollapsibleTrigger>
        {!open && warning ? (
          <AppLink href={warning.href} title={warning.label} className={cn("truncate text-warning", SIDE_FOCUS)}>{warning.label}</AppLink>
        ) : (
          <>
            <span role="img" aria-label={runtime(($) => $.health[online ? "online" : "offline"].label)}
              className={cn("size-1.5 shrink-0 rounded-full", online ? "bg-success" : "bg-warning")} />
            {machines.length === 1 ? (
              <span className="min-w-0 flex-1 truncate font-medium" title={machine.title}>{machine.title}</span>
            ) : (
              <select aria-label={runtime(($) => $.page.title)} title={machine.title}
                className={cn("min-w-0 flex-1 truncate rounded-md bg-transparent font-medium", SIDE_FOCUS)}
                value={machine.key} onChange={(event) => {
                  const value = event.target.value;
                  setSelected(value);
                  try { defaultStorage.setItem(storageKey, value); } catch { /* Storage may be disabled. */ }
                }}>
                {machines.map((m) => (
                  <option key={m.key} value={m.key}>{m.title} · {runtime(($) => $.health[m.onlineCount ? "online" : "offline"].label)}</option>
                ))}
              </select>
            )}
            <span className={cn("max-w-2/3 truncate text-muted-foreground", !open && first?.tightest && TEXT_TONE[first.tightest.tone])} title={heading}>{heading}</span>
          </>
        )}
      </div>
      <CollapsibleContent>
        <div key={machine.key} className="max-h-30 overflow-y-auto">
          {warning && <AppLink href={warning.href} title={warning.label} className={cn(row, "text-warning")}><span className="truncate">{warning.label}</span></AppLink>}
          {error && <AppLink className={row} href={paths.runtimes()}>{t(($) => $.side.quota_error)}</AppLink>}
          {limits.isPending && <div className="px-2 py-1">{common(($) => $.loading)}</div>}
          {entries.map((entry) => <QuotaRow key={entry.runtime.id} entry={entry} />)}
          {limits.data && unknown.length > 0 && (
            <Collapsible>
              <CollapsibleTrigger className={cn(row, "group text-muted-foreground")}>
                <ChevronRight aria-hidden className={arrow} />
                {t(($) => $.side.unmeasured)} · {unknown.length}
              </CollapsibleTrigger>
              <CollapsibleContent>
                {unknown.map((r) => {
                  const reason = reports[r.id]?.unavailable;
                  return <div key={r.id} className="break-words px-2 py-1">{runtimeRowLabel(r, machine.title)}
                    {reason && <div className="text-muted-foreground">{runtime(($) => $.rate_limits.unknown_reason[reason])}</div>}
                  </div>;
                })}
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function MemberQuotas({ wsId }: { wsId: string }) {
  const status = useMachineStatus(wsId, false);
  const paths = useWorkspacePaths();
  const { t } = useT("runtimes");
  const { t: windowText } = useT("window");
  if (status.list.isPending) return null;
  if (!status.machines.length) {
    return <AppLink href={paths.runtimes()} className={row}>
      {status.list.isError ? windowText(($) => $.side.quota_error) : t(($) => $.connect.title)}
    </AppLink>;
  }
  const key = `multica.quota.machine:${status.userId}:${wsId}`;
  return <MachineDock key={key} status={status} storageKey={key} />;
}

export function SideQuotas({ guest, wsId }: { guest: boolean; wsId: string }) {
  return guest ? null : <MemberQuotas wsId={wsId} />;
}
