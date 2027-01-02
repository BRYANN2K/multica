// The line at the foot of the window: silent when all is well. It says a lost
// connection, an update, a quota running short, a machine gone, a branch ahead,
// and each part opens its page. What waits for the person and who is at work are
// told by the switch and the side list; so are machines and quotas while the
// side list is open.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import { useWindowStore } from "@multica/core/window";
import { useIsGuest } from "@multica/core/permissions";
import { projectResourcesOptions } from "@multica/core/projects";
import { reposIn } from "@multica/core/projects/branches";
import { projectPipelines, releaseOptions, releasePipelines, usePlanStore } from "@multica/core/projects/plan-store";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { AgentRuntime } from "@multica/core/types";
import { GitBranch, Server } from "@multica/ui/icons";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { RealtimeConnectionStatus, TrialStatus, useOwnOfflineRunsAlert } from "@multica/views/layout";
import { AppLink } from "@multica/views/navigation";
import { usePlanHost } from "@multica/views/projects/plan";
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
    // On pace, there is nothing to say.
    if (!view || !used || (!view.limited && view.tone === "normal")) return null;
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
  const p = useWorkspacePaths();
  const offline = useMemo(
    () => buildRuntimeMachines([...runtimes], { now }).filter((machine) => !machine.runtimes.some((runtime) => runtime.status === "online")).length,
    [runtimes, now],
  );
  if (offline === 0) return null;
  return (
    <Part href={p.runtimes()} className="max-[1100px]:hidden">
      <Server aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{t(($) => $.status.machines_offline, { count: offline })}</span>
    </Part>
  );
}

/** How far the first branch of the release is ahead of the next, for the project at hand. */
function Branch({ wsId }: { wsId: string }) {
  const minutes = usePlanStore((state) => state.settings.branchMinutes);
  const projectId = useWorkbenchStore((state) => state.context?.projectId ?? "");
  const { readBranches } = usePlanHost();
  const pipelines = usePlanStore((state) => projectPipelines(state, wsId, projectId));
  const { data: resources } = useQuery({
    ...projectResourcesOptions(wsId, projectId),
    enabled: Boolean(readBranches && projectId && pipelines),
  });
  const configured = releasePipelines(pipelines, reposIn(resources ?? []));
  const pipeline = configured[0];
  if (!readBranches || !pipeline || configured.length !== 1) return null;
  return <Ahead options={releaseOptions(wsId, projectId, pipeline.repo, pipeline.names, readBranches, minutes)} repo={pipeline.repo} />;
}

function Ahead({ options, repo }: { options: ReturnType<typeof releaseOptions>; repo: string }) {
  const { t } = useT("window");
  const p = useWorkspacePaths();
  const { data } = useQuery(options);
  const [first, next] = data?.branches ?? [];
  if (!first || !next?.behind) return null;
  const ahead = next.behind.pulls.length + next.behind.others;
  if (ahead === 0) return null;
  return (
    <Part href={p.inbox()} label={repo} className="max-[900px]:hidden">
      <GitBranch aria-hidden className="size-3 shrink-0" />
      <span className="text-foreground">{first.name}</span>
      <span className="truncate">
        {t(($) => $.status.ahead, { count: ahead, branch: next.name })}
      </span>
    </Part>
  );
}

export function StatusLine() {
  const wsId = useCurrentWorkspace()?.id;
  return wsId ? <Line wsId={wsId} /> : <div className="h-2 shrink-0" />;
}

function Line({ wsId }: { wsId: string }) {
  const { t } = useT("window");
  const guest = useIsGuest(wsId);
  const now = useMinute();
  const { data: runtimes } = useQuery({ ...runtimeListOptions(wsId), enabled: !guest });
  const alert = useOwnOfflineRunsAlert(guest ? undefined : wsId);
  const { isCompact, open } = useSidebar();
  // The Studio frame says what is left of the plans in its top bar and counts the
  // machines in its list: only what is wrong or about the project stays here.
  const studio = useWindowStore((state) => state.frame === "studio");
  // The side list's own warning says these already.
  const said = !studio && !isCompact && open;
  return (
    // With nothing to say it is only the margin under the window.
    <footer
      data-slot="window-status"
      aria-label={t(($) => $.status.label)}
      className={cn("flex h-8 shrink-0 items-center gap-4 overflow-hidden px-4 text-caption text-muted-foreground tabular-nums", studio ? "empty:h-0" : "empty:h-2")}
    >
      {alert && !said ? (
        <Part href={alert.href} className="text-warning">
          {dot("bg-warning")}
          <span className="truncate">{alert.label}</span>
        </Part>
      ) : null}
      <RealtimeConnectionStatus />
      <TrialStatus wsId={wsId} />
      <UpdateRailEntry />
      {studio || guest || !runtimes || said ? null : (
        <>
          <Quotas wsId={wsId} runtimes={runtimes} now={now} />
          <Machines runtimes={runtimes} now={now} />
        </>
      )}
      <Branch wsId={wsId} />
    </footer>
  );
}
