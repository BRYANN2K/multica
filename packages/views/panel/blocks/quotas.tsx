"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import { Gauge } from "@multica/ui/icons";
import { useMinuteNow } from "../../common/use-now";
import { partitionRuntimeQuotas } from "../../runtimes/components/runtime-quota-popover";
import { useT } from "../../i18n";
import { usePanelContext } from "../panel-context";
import { BlockFrame, Meter, type BlockProps } from "./frame";

const SHOWN = 4;

/** The tightest window of each account the viewer's agents run under. */
export function QuotasBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const { data: limits } = useQuery(workspaceRuntimeRateLimitsOptions(wsId));
  const now = useMinuteNow();
  const { myOnline, myOffline, shared } = partitionRuntimeQuotas(runtimes, limits?.rate_limits ?? {}, userId, now);
  const entries = [...myOnline, ...myOffline, ...shared].filter((e) => e.tightest?.used !== undefined).slice(0, SHOWN);
  if (entries.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.quotas)} icon={Gauge}>
      {entries.map(({ runtime, label, machine, tightest }) => (
        <Meter
          key={runtime.id}
          label={machine ? `${label} · ${machine}` : label}
          percent={tightest!.used!}
          value={t(($) => $.progress.percent, { percent: Math.round(tightest!.used!) })}
          tone={tightest!.tone === "normal" ? undefined : tightest!.tone}
        />
      ))}
    </BlockFrame>
  );
}
