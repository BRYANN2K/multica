"use client";

// Stops every run of the workspace, after saying how many there are.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { api } from "@multica/core/api";
import type { AgentTask } from "@multica/core/types";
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
import { useT } from "../i18n";

/** Cancellations sent at once. */
const AT_ONCE = 6;

export function stoppable(tasks: readonly AgentTask[]) {
  const running = tasks.filter((task) => task.status === "running");
  // A deferred run waits for a person's verification: it is not under way.
  const queued = tasks.filter((task) => ["queued", "dispatched", "waiting_local_directory"].includes(task.status));
  return { running, queued };
}

async function cancelAll(ids: readonly string[]): Promise<number> {
  let next = 0;
  let failed = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++]!;
      await api.cancelTaskById(id).catch(() => failed++);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return failed;
}

export function StopAllDialog({ wsId, open, onOpenChange }: { wsId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useT("window");
  const client = useQueryClient();
  const snapshot = agentTaskSnapshotOptions(wsId);
  const { data } = useQuery({ ...snapshot, enabled: open && !!wsId });
  const { running, queued } = stoppable(data ?? []);
  const total = running.length + queued.length;
  // Toast and refresh are the mutation's own: the dialog is gone before the answers.
  const stop = useMutation({
    mutationFn: cancelAll,
    onSuccess: (failed) => {
      if (failed > 0) toast.error(t(($) => $.side.stop_all_failed, { count: failed }));
    },
    onSettled: () => client.invalidateQueries({ queryKey: snapshot.queryKey }),
  });

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(($) => $.side.stop_all_title)}</AlertDialogTitle>
          <AlertDialogDescription>
            {total === 0
              ? t(($) => $.side.stop_all_none)
              : [
                  running.length > 0 && t(($) => $.side.stop_all_running, { count: running.length }),
                  queued.length > 0 && t(($) => $.side.stop_all_queued, { count: queued.length }),
                ]
                  .filter(Boolean)
                  .join(" ")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t(($) => $.side.cancel)}</AlertDialogCancel>
          {total > 0 && (
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                stop.mutate([...queued, ...running].map((task) => task.id));
                onOpenChange(false);
              }}
            >
              {t(($) => $.side.stop_all_confirm, { count: total })}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
