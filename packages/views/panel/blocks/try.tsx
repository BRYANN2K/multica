"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useControlIssueEnvironment, type IssueEnvironmentControl } from "@multica/core/issues/environments";
import { issueEnvironmentsOptions } from "@multica/core/issues/queries";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import type { IssueEnvironment } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Columns2, ExternalLink, Globe, RotateCw, Square, SquareTerminal } from "@multica/ui/icons";
import { EnvironmentLogDialog } from "../../issues/components/environment-log-dialog";
import { environmentTitle, isLive, pendingAction } from "../../issues/components/environment-model";
import { useT } from "../../i18n";
import { useWindowHost } from "../../window";
import { useBlockIssueId, usePanelContext } from "../panel-context";
import { BlockFrame, ROW, StateDot, type BlockProps } from "./frame";

function Environment({ env, issueId }: { env: IssueEnvironment; issueId: string }) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const host = useWindowHost();
  const control = useControlIssueEnvironment(issueId);
  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const [log, setLog] = useState(false);
  const runtime = runtimes.find((r) => r.id === env.runtime_id);
  const offline = runtime?.status === "offline";
  const pending = pendingAction(env);
  const title = environmentTitle(env);
  const run = (action: IssueEnvironmentControl) =>
    control.mutate(action, { onError: (error) => toast.error(t(($) => $.try.failed), { description: error.message }) });
  const restart = () => run({ action: "restart", environmentId: env.id });
  const act = (label: string, icon: ReactNode, onClick: () => void, disabled = false) => (
    <IconButton size="icon-xs" label={label} disabled={disabled} onClick={onClick}>
      {icon}
    </IconButton>
  );
  return (
    <div>
      <div className={ROW}>
        <StateDot tone={offline ? "muted" : env.state === "running" ? "success" : "warning"} />
        <span className="min-w-0 flex-1 truncate" title={env.url || title}>
          {title}
          {env.port && !environmentTitle(env).includes(String(env.port)) ? <span className="text-muted-foreground tabular-nums"> {t(($) => $.try.port, { port: env.port })}</span> : null}
        </span>
      </div>
      <div className="-ml-1 flex flex-wrap items-center">
        {env.url &&
          act(t(($) => $.try.open), <ExternalLink />, () => (host ? host.open({ kind: "link", url: env.url }) : void window.open(env.url, "_blank", "noopener")))}
        {env.url && host && act(t(($) => $.try.beside), <Columns2 />, () => host.open({ kind: "link", url: env.url }, { beside: true }))}
        {act(t(($) => $.try.log), <SquareTerminal />, () => setLog(true))}
        {env.source === "config" && act(t(($) => $.try.restart), <RotateCw />, restart, offline || !!pending)}
        {act(t(($) => $.try.stop), <Square />, () => run({ action: "stop", environmentId: env.id }), offline || !!pending)}
      </div>
      {log && (
        <EnvironmentLogDialog
          issueId={issueId}
          env={env}
          open
          onOpenChange={setLog}
          machineTitle={runtime?.custom_name || runtime?.name || null}
          originLabel={null}
          offline={offline}
          canRestart={env.source === "config"}
          onRestart={restart}
        />
      )}
    </div>
  );
}

export function TryBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const issueId = useBlockIssueId(block);
  const { data } = useQuery({ ...issueEnvironmentsOptions(wsId, issueId ?? ""), enabled: !!issueId });
  const live = (data?.environments ?? []).filter(isLive);
  if (!issueId || live.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.try)} icon={Globe}>
      <div className="flex flex-col gap-2">
        {live.map((env) => (
          <Environment key={env.id} env={env} issueId={issueId} />
        ))}
      </div>
    </BlockFrame>
  );
}
