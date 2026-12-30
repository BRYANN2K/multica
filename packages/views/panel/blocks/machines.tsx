"use client";

import { useQuery } from "@tanstack/react-query";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { Server } from "@multica/ui/icons";
import { useMinuteNow } from "../../common/use-now";
import { useT } from "../../i18n";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { buildRuntimeMachines } from "../../runtimes/components/runtime-machines";
import { usePanelContext } from "../panel-context";
import { BlockFrame, Meter, ROW, StateDot, type BlockProps } from "./frame";

export function MachinesBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const { disks = [] } = usePlanHost();
  const lowDisk = usePlanStore((s) => s.settings.lowDiskPercent);
  const { data = [] } = useQuery(runtimeListOptions(wsId));
  const now = useMinuteNow();
  const machines = buildRuntimeMachines([...data], { now });
  if (machines.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.machines)} icon={Server}>
      {machines.map((machine) => {
        const online = machine.runtimes.some((r) => r.status === "online");
        const disk = disks.find((d) => machine.daemonId !== null && d.daemonId === machine.daemonId);
        return (
          <div key={machine.id}>
            <div className={ROW}>
              <StateDot tone={online ? "success" : "muted"} />
              <span className="min-w-0 flex-1 truncate" title={machine.title}>
                {machine.title}
              </span>
              <span className="shrink-0 text-muted-foreground">{online ? t(($) => $.machines.online) : t(($) => $.machines.offline)}</span>
            </div>
            {disk && <Meter label={t(($) => $.machines.disk)} percent={100 - disk.freePercent} value={t(($) => $.machines.free, { percent: Math.floor(disk.freePercent) })} tone={disk.freePercent < lowDisk ? "critical" : undefined} />}
          </div>
        );
      })}
    </BlockFrame>
  );
}
