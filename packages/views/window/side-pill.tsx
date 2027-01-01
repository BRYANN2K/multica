"use client";

// The one warning at the foot of the side list: a machine that is offline, else a
// quota running short. Silent the rest of the time.

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspacePaths } from "@multica/core/paths";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { AgentRuntime } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { AppLink } from "../navigation";
import { useT } from "../i18n";
import { useOwnOfflineRunsAlert } from "../layout/panels/team-status";
import { useMinuteTick, useRateLimitText } from "../runtimes/components/rate-limit-section";
import { buildRuntimeMachines } from "../runtimes/components/runtime-machines";
import { partitionRuntimeQuotas } from "../runtimes/components/runtime-quota-popover";
import { SIDE_FOCUS } from "./side-styles";


const NONE: AgentRuntime[] = [];

export function useMachineStatus(wsId: string, guest: boolean) {
  const { t } = useT("window");
  const paths = useWorkspacePaths();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const now = useMinuteTick();
  const waiting = useOwnOfflineRunsAlert(guest ? undefined : wsId);
  const list = useQuery({ ...runtimeListOptions(wsId), enabled: !guest });
  const runtimes = list.data ?? NONE;
  const enabled = !guest && runtimes.length > 0;
  const { data: agents } = useQuery({ ...agentListOptions(wsId), enabled });
  const limits = useQuery({ ...workspaceRuntimeRateLimitsOptions(wsId), enabled });

  // A device name can recur under another owner, especially without a daemon ID.
  const machines = useMemo(() => {
    const groups = new Map<string | null, AgentRuntime[]>();
    for (const runtime of runtimes) {
      const group = groups.get(runtime.owner_id) ?? [];
      group.push(runtime);
      groups.set(runtime.owner_id, group);
    }
    return [...groups].flatMap(([owner, group]) =>
      buildRuntimeMachines(group, { now, currentUserId: userId }).map((machine) => ({
        ...machine, key: JSON.stringify([owner, machine.id]), mine: !!userId && owner === userId,
      })),
    ).sort((a, b) => Number(b.mine) - Number(a.mine) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  }, [runtimes, now, userId]);

  const used = new Set((agents ?? []).filter((agent) => !agent.archived_at).map((agent) => agent.runtime_id));
  const offline = machines.filter((m) => m.mine && !m.onlineCount && m.runtimes.some((r) => used.has(r.id)));
  const [machine] = offline;
  const alert = waiting ?? (machine && (offline.length === 1
    ? { label: t(($) => $.side.machine_offline, { machine: machine.title }), href: paths.runtimeDetail(machine.id) }
    : { label: t(($) => $.status.machines_offline, { count: offline.length }), href: paths.runtimes() }));
  return { machines, alert, userId, now, limits, list };
}

export function useMachinePill(wsId: string, guest: boolean): { label: string; href: string } | null {
  const paths = useWorkspacePaths();
  const text = useRateLimitText();
  const { machines, alert, userId, now, limits, list } = useMachineStatus(wsId, guest);
  if (guest) return null;
  if (alert) return alert;
  for (const entry of partitionRuntimeQuotas(list.data ?? NONE, limits.data?.rate_limits ?? {}, userId, now).myOnline) {
    const view = entry.tightest;
    const used = view && !view.hasReset ? text.usageShort(view) : null;
    if (!view || !used || (!view.limited && view.tone === "normal")) continue;
    const on = machines.find((m) => m.runtimes.some((r) => r.id === entry.runtime.id));
    return {
      label: [`${entry.label} ${used}`, text.reset(view)].filter(Boolean).join(", "),
      href: on ? paths.runtimeDetail(on.id) : paths.runtimes(),
    };
  }
  return null;
}

export function SidePill({ wsId, guest }: { wsId: string; guest: boolean }) {
  const pill = useMachinePill(wsId, guest);
  if (!pill) return null;
  return (
    <AppLink
      href={pill.href}
      title={pill.label}
      className={`mb-1 flex h-7 items-center gap-2 rounded-md bg-warning/10 px-2 text-caption text-foreground hover:bg-warning/15 ${SIDE_FOCUS}`}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      <span className="min-w-0 truncate">{pill.label}</span>
    </AppLink>
  );
}
