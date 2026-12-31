"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { paths, useCurrentWorkspace, useWorkspaceSlug } from "@multica/core/paths";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { AgentTask } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Loader2, Square, SquareTerminal } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { useOptionalNavigation } from "../../navigation";
import { useLocalDaemonStatus } from "../../platform/use-local-daemon-status";
import { useWindowHost, type WindowHost } from "../../window";
import { RetryRunButton } from "./retry-run-button";
import { TerminateTaskConfirmDialog } from "./terminate-task-confirm-dialog";

const ACTIVE: ReadonlySet<AgentTask["status"]> = new Set(["queued", "dispatched", "waiting_local_directory", "running"]);

/** A run that ended, whatever way, can be started again. */
export function canRestartRun(task: AgentTask): boolean {
  const ended = task.status === "completed" || task.status === "failed" || task.status === "cancelled";
  return ended && !!task.issue_id && !task.reassigned_to_task_id;
}

/** A running run has something to open, in the full window only. */
export function useHasRunTerminal(task: AgentTask): boolean {
  return !!useWindowHost() && task.status === "running";
}

/**
 * Gives `children` the way into a running run: a terminal in its folder when the
 * folder is on this computer, the live view of the run otherwise. Draws nothing
 * when there is nothing to open, and reads nothing then either.
 */
export function RunTerminal({ task, children }: { task: AgentTask; children: (open: () => void) => ReactNode }) {
  const host = useWindowHost();
  return host && task.status === "running" ? (
    <OpenRun task={task} host={host}>
      {children}
    </OpenRun>
  ) : null;
}

function OpenRun({ task, host, children }: { task: AgentTask; host: WindowHost; children: (open: () => void) => ReactNode }) {
  const slug = useWorkspaceSlug();
  const wsId = useCurrentWorkspace()?.id ?? "";
  const navigation = useOptionalNavigation();
  const { getAgentName } = useActorName();
  const { daemonId } = useLocalDaemonStatus();
  const { data: runtimes } = useQuery({ ...runtimeListOptions(wsId), enabled: !!wsId });
  const runtime = runtimes?.find((item) => item.id === task.runtime_id);
  const here = !!daemonId && runtime?.runtime_mode === "local" && runtime.daemon_id === daemonId;
  const folder = here ? task.durable_work_dir || task.work_dir : null;
  return children(() => {
    if (folder) {
      host.open({ kind: "new-terminal", targetId: "local", cwd: folder, title: getAgentName(task.agent_id) }, { beside: true });
    } else if (navigation && slug && task.issue_id) {
      navigation.push(paths.workspace(slug).chatRun(task.issue_id, task.agent_id));
    }
  });
}

/**
 * What can be done to one run: open its terminal and stop it while it goes,
 * restart it once it has ended.
 */
export function RunActions({ task, onLeave }: { task: AgentTask; onLeave?: () => void }) {
  const { t } = useT("issues");
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  if (!task.issue_id) return null;
  if (!ACTIVE.has(task.status)) {
    return canRestartRun(task) ? <RetryRunButton task={task} issueId={task.issue_id} labelled /> : null;
  }
  const stop = async () => {
    setStopping(true);
    try {
      await api.cancelTask(task.issue_id, task.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t(($) => $.execution_log.cancel_failed));
      setStopping(false);
    }
  };
  return (
    <div className="flex shrink-0 items-center gap-1">
      <RunTerminal task={task}>
        {(open) => (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => {
              onLeave?.();
              open();
            }}
          >
            <SquareTerminal aria-hidden className="size-3.5" />
            {t(($) => $.execution_log.open_terminal)}
          </Button>
        )}
      </RunTerminal>
      <Button variant="ghost" size="sm" className="gap-1.5 text-destructive hover:text-destructive" disabled={stopping} onClick={() => setAsking(true)}>
        {stopping ? (
          <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
        ) : (
          <Square aria-hidden className="size-2.5 fill-current" />
        )}
        {t(($) => $.inline_run.stop)}
      </Button>
      <TerminateTaskConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        showRunningNote={task.status !== "queued"}
        onConfirm={() => void stop()}
      />
    </div>
  );
}
