// The line at the foot of the window: who is at work, what waits for the
// person, quotas, machines and the branch. What the app does not know is left
// out, and each part opens its page.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useAuthStore } from "@multica/core/auth";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { projectResourcesOptions } from "@multica/core/projects";
import { branchNames, reposIn } from "@multica/core/projects/branches";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { AgentRuntime } from "@multica/core/types";
import { GitBranch, Server } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useLocale, useT } from "@multica/views/i18n";
import { RealtimeConnectionStatus, TrialStatus, useOwnOfflineRunsAlert } from "@multica/views/layout";
import { AppLink } from "@multica/views/navigation";
import { usePlan, usePlanHost } from "@multica/views/projects/plan";
import { buildRuntimeMachines, partitionRuntimeQuotas, useRateLimitText } from "@multica/views/runtimes";
import { UpdateRailEntry } from "@/components/update-notification";
import { useWorkbenchStore } from "../shared/workbench-store";

const MINUTE_MS = 60_000;
/** Quotas past this many are read on their own page. */
const QUOTAS = 2;

function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(id);
  }, []);
  return now;
}

function Part({ href, label, className, children }: { href: string; label?: string; className?: string; children: ReactNode }) {
  return (
    <AppLink
      href={href}
      title={label}
      className={cn(
        "flex min-w-0 items-center gap-1 rounded-sm whitespace-nowrap transition-colors duration-100 hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none",
        className,
      )}
    >
      {children}
    </AppLink>
  );
}

const dot = (tone: string) => <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone)} />;

function Work({ wsId }: { wsId: string }) {
  const { t } = useT("window");
  const p = useWorkspacePaths();
  const { data: tasks } = useQuery(agentTaskSnapshotOptions(wsId));
  const { cards, loading } = usePlan(wsId);
  const working = new Set((tasks ?? []).filter((task) => task.status === "running").map((task) => task.agent_id)).size;
  const waiting = loading ? 0 : cards.filter((card) => card.group === "you").length;
  return (
    <>
      {working > 0 ? (
        <Part href={p.agents()}>
          {dot("bg-success")}
          {t(($) => $.status.at_work, { count: working })}
        </Part>
      ) : null}
      {waiting > 0 ? (
        <Part href={p.inbox()}>
          {dot("bg-warning")}
          {t(($) => $.status.waiting, { count: waiting })}
        </Part>
      ) : null}
    </>
  );
}

function Quotas({ wsId, runtimes, now }: { wsId: string; runtimes: AgentRuntime[]; now: number }) {
  const p = useWorkspacePaths();
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const text = useRateLimitText();
  const { data } = useQuery(workspaceRuntimeRateLimitsOptions(wsId));
  const mine = partitionRuntimeQuotas(runtimes, data?.rate_limits ?? {}, userId, now).myOnline;
  // The same pool on two machines is one quota.
  const shown = [...new Map(mine.map((entry) => [entry.label, entry])).values()].slice(0, QUOTAS);
  return shown.map((entry) => {
    const view = entry.tightest;
    const used = view && !view.hasReset ? text.usageShort(view) : null;
    if (!view || !used) return null;
    const reset = text.reset(view);
    return (
      <Part key={entry.runtime.id} href={p.runtimes()} className="max-[900px]:hidden">
        <span className="truncate">{[`${entry.label} ${used}`, reset].filter(Boolean).join(", ")}</span>
      </Part>
    );
  });
}

function Machines({ runtimes, now }: { runtimes: AgentRuntime[]; now: number }) {
  const { t } = useT("window");
  const locale = useLocale();
  const p = useWorkspacePaths();
  const machines = useMemo(() => buildRuntimeMachines([...runtimes], { now }), [runtimes, now]);
  if (machines.length === 0) return null;
  const online = machines.filter((machine) => machine.runtimes.some((runtime) => runtime.status === "online"));
  const offline = machines.length - online.length;
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(online.map((machine) => machine.title));
  return (
    <Part href={p.runtimes()} className="max-[1100px]:hidden">
      <Server aria-hidden className="size-3 shrink-0" />
      <span className="truncate">
        {online.length === 0
          ? t(($) => $.status.machines_offline, { count: offline })
          : online.length <= 2
            ? t(($) => $.status.online_names, { names, count: online.length })
            : t(($) => $.status.online_count, { count: online.length })}
      </span>
      {online.length > 0 && offline > 0 ? (
        <span className="text-faint-foreground">{t(($) => $.status.offline_more, { count: offline })}</span>
      ) : null}
    </Part>
  );
}

/** How far the first branch of the release is ahead of the next, for the project at hand. */
function Branch({ wsId }: { wsId: string }) {
  const { t } = useT("window");
  const p = useWorkspacePaths();
  const projectId = useWorkbenchStore((state) => state.context?.projectId ?? "");
  const { readBranches } = usePlanHost();
  const names = branchNames(usePlanStore((state) => state.settings.releaseBranches));
  const every = usePlanStore((state) => state.settings.branchMinutes) * MINUTE_MS;
  const { data: resources } = useQuery({
    ...projectResourcesOptions(wsId, projectId),
    enabled: Boolean(readBranches && projectId && names.length > 1),
  });
  const repo = resources ? reposIn(resources)[0] : undefined;
  // The key of the plan's own lines: one look at the repository serves both.
  const { data } = useQuery({
    queryKey: ["plan", "branches", repo, names],
    queryFn: () => readBranches!(repo!, names),
    enabled: Boolean(readBranches && repo),
    staleTime: every,
    refetchInterval: every,
    networkMode: "always",
  });
  const [first, next] = data?.branches ?? [];
  if (!first || !next?.behind) return null;
  const ahead = next.behind.pulls.length + next.behind.others;
  return (
    <Part href={p.inbox()} label={repo} className="max-[900px]:hidden">
      <GitBranch aria-hidden className="size-3 shrink-0" />
      <span className="text-foreground">{first.name}</span>
      <span className="truncate">
        {ahead > 0
          ? t(($) => $.status.ahead, { count: ahead, branch: next.name })
          : t(($) => $.status.level, { branch: next.name })}
      </span>
    </Part>
  );
}

export function StatusLine() {
  const wsId = useCurrentWorkspace()?.id;
  return wsId ? <Line wsId={wsId} /> : <div className="h-8 shrink-0" />;
}

function Line({ wsId }: { wsId: string }) {
  const { t } = useT("window");
  const guest = useIsGuest(wsId);
  const now = useMinute();
  const { data: runtimes } = useQuery({ ...runtimeListOptions(wsId), enabled: !guest });
  const alert = useOwnOfflineRunsAlert(guest ? undefined : wsId);
  return (
    <footer
      data-slot="window-status"
      aria-label={t(($) => $.status.label)}
      className="flex h-8 shrink-0 items-center gap-4 overflow-hidden px-4 text-caption text-muted-foreground tabular-nums"
    >
      {guest ? null : <Work wsId={wsId} />}
      {alert ? (
        <Part href={alert.href} className="text-warning">
          {dot("bg-warning")}
          <span className="truncate">{alert.label}</span>
        </Part>
      ) : null}
      <div className="ml-auto flex min-w-0 items-center gap-4">
        <RealtimeConnectionStatus />
        <TrialStatus wsId={wsId} />
        <UpdateRailEntry />
        {guest || !runtimes ? null : (
          <>
            <Quotas wsId={wsId} runtimes={runtimes} now={now} />
            <Machines runtimes={runtimes} now={now} />
          </>
        )}
        <Branch wsId={wsId} />
      </div>
    </footer>
  );
}
