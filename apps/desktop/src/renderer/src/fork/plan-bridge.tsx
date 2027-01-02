// What the desktop app adds to the Plan page: the review of a card, the room
// left on this Mac, and the watch over cards no one has.

import { useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PlanHostProvider, PlanWatcher, type PlanHost } from "@multica/views/projects/plan";
import { PromiseKeeper } from "@multica/views/projects/promises";
import { PullBridge } from "./pull-bridge";
import { RunBridge } from "./run-bridge";
import { openReview } from "./shared/open-tab";
import { forkKeys } from "./shared/queries";

const DISK_MS = 5 * 60_000;

export function PlanBridge({ children }: { children: ReactNode }) {
  const { data: disk } = useQuery({
    queryKey: [...forkKeys.all, "disk"],
    queryFn: async () => {
      const [{ name, freePercent }, daemon] = await Promise.all([
        window.desktopAPI.forkWorkbench.readDisk(),
        window.daemonAPI.getStatus().catch(() => null),
      ]);
      return { freePercent, daemonId: daemon?.daemonId ?? null, name: daemon?.deviceName ?? name };
    },
    refetchInterval: DISK_MS,
  });
  const host = useMemo<PlanHost>(
    () => ({
      openReview: (issueId) => openReview(issueId),
      readBranches: window.desktopAPI.forkWorkbench.readBranches,
      listBranches: window.desktopAPI.forkWorkbench.listBranches,
      readOpenPulls: window.desktopAPI.forkWorkbench.readOpenPulls,
      train: window.desktopAPI.forkWorkbench.train,
      promises: window.desktopAPI.forkWorkbench.promises,
      disks: disk && disk.freePercent !== null ? [{ ...disk, freePercent: disk.freePercent }] : [],
    }),
    [disk],
  );
  return (
    <PlanHostProvider value={host}>
      <PlanWatcher />
      <PromiseKeeper />
      <RunBridge>
        <PullBridge>{children}</PullBridge>
      </RunBridge>
    </PlanHostProvider>
  );
}
