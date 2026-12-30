"use client";

import { useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "@multica/ui/icons";
import { useWorkspaceId } from "@multica/core/hooks";
import { endedWithoutReport } from "@multica/core/projects/owner";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { agentListOptions } from "@multica/core/workspace/queries";
import type { AgentTask } from "@multica/core/types";
import { useT } from "../../../i18n";
import { buildRuntimeMachines } from "../../../runtimes/components/runtime-machines";
import { usePlanHost } from "./plan-host";
import { useClock } from "./plan-text";
import type { Plan } from "./use-plan";

/** One line for each thing wrong with a machine. Nothing when all is well. */
export function MachineLines({ plan }: { plan: Plan }) {
  const { t } = useT("plan");
  const wsId = useWorkspaceId();
  const clock = useClock();
  const { disks = [] } = usePlanHost();
  const lowDisk = usePlanStore((s) => s.settings.lowDiskPercent);
  const { data: runtimes } = useQuery(runtimeListOptions(wsId));
  const { data: agents } = useQuery(agentListOptions(wsId));
  if (!runtimes) return null;

  const used = new Set((agents ?? []).filter((a) => !a.archived_at).map((a) => a.runtime_id));
  const machines = buildRuntimeMachines([...runtimes], { now: plan.now });
  const lines: { key: string; text: string }[] = [];
  for (const machine of machines) {
    const own = machine.runtimes.filter((r) => used.has(r.id));
    if (own.length > 0 && own.every((r) => r.status === "offline")) {
      lines.push({ key: `off-${machine.id}`, text: t(($) => $.machine.offline, { machine: machine.title }) });
    }
    const ids = new Set(machine.runtimes.map((r) => r.id));
    const lost = lastLostRun(plan, ids);
    if (lost) {
      lines.push({
        key: `lost-${lost.id}`,
        text: t(($) => $.machine.lost_run, {
          machine: machine.title,
          agent: agents?.find((a) => a.id === lost.agent_id)?.name ?? "",
          time: clock(lost.completed_at!),
        }),
      });
    }
  }
  for (const disk of disks) {
    if (disk.freePercent >= lowDisk) continue;
    const machine = machines.find((m) => m.daemonId !== null && m.daemonId === disk.daemonId);
    lines.push({
      key: `disk-${disk.name}`,
      text: t(($) => $.machine.disk, { machine: machine?.title ?? disk.name, percent: Math.floor(disk.freePercent) }),
    });
  }
  if (lines.length === 0) return null;
  return (
    <ul data-testid="plan-machines" className="space-y-1">
      {lines.map(({ key, text }) => (
        <li key={key} className="flex items-start gap-2 text-body text-warning">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {text}
        </li>
      ))}
    </ul>
  );
}

/** The last run of these runtimes, when the machine was lost under it and no one took its card since. */
function lastLostRun(plan: Plan, runtimeIds: ReadonlySet<string>): AgentTask | null {
  let last: AgentTask | null = null;
  for (const tasks of plan.tasksByIssue.values()) {
    for (const task of tasks) {
      if (!runtimeIds.has(task.runtime_id) || !task.completed_at) continue;
      if (!last || task.completed_at > last.completed_at!) last = task;
    }
  }
  if (!last || !endedWithoutReport(last)) return null;
  return plan.owners.get(last.issue_id)?.kind === "nobody" ? last : null;
}
