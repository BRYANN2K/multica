"use client";

/**
 * Asked before a machine updates: which runs it has in progress. The daemon
 * never stops one; an update waits for them to end, and this says so.
 */

import { useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents/queries";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { AgentTask } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { useT } from "../../i18n";

const IN_PROGRESS: ReadonlySet<AgentTask["status"]> = new Set([
  "dispatched",
  "running",
  "waiting_local_directory",
]);
const SHOWN = 5;

export function runsInProgress(tasks: readonly AgentTask[], runtimeIds: readonly string[]): AgentTask[] {
  const mine = new Set(runtimeIds);
  return tasks.filter((task) => mine.has(task.runtime_id) && IN_PROGRESS.has(task.status));
}

function RunLine({ wsId, task, agent }: { wsId: string; task: AgentTask; agent: string | undefined }) {
  const { t } = useT("runtimes");
  const { data: issue } = useQuery({
    ...issueDetailOptions(wsId, task.issue_id),
    enabled: !!task.issue_id && !task.issue_title,
  });
  const identifier = task.issue_identifier ?? issue?.identifier;
  const title = task.issue_title ?? issue?.title;
  return (
    <li className="flex min-w-0 items-baseline gap-2 py-1">
      <span className="shrink-0 font-medium text-foreground">{agent ?? t(($) => $.update.confirm.unknown_agent)}</span>
      <span className="min-w-0 truncate text-muted-foreground">
        {title ? [identifier, title].filter(Boolean).join(" ") : t(($) => $.update.confirm.no_task)}
      </span>
    </li>
  );
}

/** Mounted only while asking, so the machine's runs are read when it matters. */
export function UpdateConfirm({
  runtimeIds,
  onConfirm,
  onClose,
}: {
  runtimeIds: readonly string[];
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useT("runtimes");
  const wsId = useCurrentWorkspace()?.id ?? "";
  const snapshot = useQuery({ ...agentTaskSnapshotOptions(wsId), enabled: !!wsId, staleTime: 0 });
  const { data: agents = [] } = useQuery({ ...agentListOptions(wsId), enabled: !!wsId });
  const runs = runsInProgress(snapshot.data ?? [], runtimeIds);

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(($) => $.update.confirm.title)}</AlertDialogTitle>
          <AlertDialogDescription>
            {snapshot.isLoading
              ? t(($) => $.update.confirm.reading)
              : snapshot.isError
                ? t(($) => $.update.confirm.unread)
                : runs.length
                  ? t(($) => $.update.confirm.runs, { count: runs.length })
                  : t(($) => $.update.confirm.idle)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {runs.length ? (
          <ul className="min-w-0 text-label">
            {runs.slice(0, SHOWN).map((task) => (
              <RunLine
                key={task.id}
                wsId={wsId}
                task={task}
                agent={agents.find((agent) => agent.id === task.agent_id)?.name}
              />
            ))}
            {runs.length > SHOWN ? (
              <li className="py-1 text-muted-foreground">
                {t(($) => $.update.confirm.more, { count: runs.length - SHOWN })}
              </li>
            ) : null}
          </ul>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t(($) => $.update.cancel)}</AlertDialogCancel>
          <AlertDialogAction
            disabled={snapshot.isLoading}
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {t(($) => $.update.action)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
