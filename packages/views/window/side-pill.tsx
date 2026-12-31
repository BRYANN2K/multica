"use client";

// The one warning at the foot of the side list: a machine that is offline, else a
// quota running short. Silent the rest of the time.

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspacePaths } from "@multica/core/paths";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { AgentRuntime } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { AppLink } from "../navigation";
import { useT } from "../i18n";
import { useOwnOfflineRunsAlert } from "../layout/panels/team-status";
import { useRateLimitText } from "../runtimes/components/rate-limit-section";
import { buildRuntimeMachines } from "../runtimes/components/runtime-machines";
import { partitionRuntimeQuotas } from "../runtimes/components/runtime-quota-popover";
import { SIDE_FOCUS } from "./side-styles";

const MINUTE_MS = 60_000;
const NONE: AgentRuntime[] = [];

export function useMachinePill(wsId: string, guest: boolean): { label: string; href: string } | null {
  const { t } = useT("window");
  const paths = useWorkspacePaths();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const text = useRateLimitText();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(id);
  }, []);
  const waiting = useOwnOfflineRunsAlert(guest ? undefined : wsId);
  const { data: runtimes = NONE } = useQuery({ ...runtimeListOptions(wsId), enabled: !guest });
  const { data: agents } = useQuery({ ...agentListOptions(wsId), enabled: !guest });
  const { data: limits } = useQuery({ ...workspaceRuntimeRateLimitsOptions(wsId), enabled: !guest });

  // The person's own machines that an agent lives on and that answer no more.
  const offline = useMemo(() => {
    const used = new Set((agents ?? []).filter((agent) => !agent.archived_at).map((agent) => agent.runtime_id));
    return buildRuntimeMachines([...runtimes], { now }).filter(
      (machine) =>
        machine.runtimes.every((r) => r.status !== "online") &&
        machine.runtimes.some((r) => r.owner_id === userId && used.has(r.id)),
    );
  }, [agents, runtimes, userId, now]);

  if (guest) return null;
  if (waiting) return waiting;
  const [machine] = offline;
  if (machine) {
    return offline.length === 1
      ? { label: t(($) => $.side.machine_offline, { machine: machine.title }), href: paths.runtimeDetail(machine.id) }
      : { label: t(($) => $.status.machines_offline, { count: offline.length }), href: paths.runtimes() };
  }
  for (const entry of partitionRuntimeQuotas(runtimes, limits?.rate_limits ?? {}, userId, now).myOnline) {
    const view = entry.tightest;
    const used = view && !view.hasReset ? text.usageShort(view) : null;
    // On pace, there is nothing to say.
    if (!view || !used || (!view.limited && view.tone === "normal")) continue;
    const on = buildRuntimeMachines([...runtimes], { now }).find((m) => m.runtimes.some((r) => r.id === entry.runtime.id));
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
