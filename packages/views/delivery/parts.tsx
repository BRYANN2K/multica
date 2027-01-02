"use client";

/** What the passing and version dialogs share. */

import { useEffect, useRef, type ReactNode } from "react";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { ArrowUpRight } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { DialogFooter } from "@multica/ui/components/ui/dialog";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { useT } from "../i18n";
import { AppLink } from "../navigation";

/** Whether the dialog that sent something is still there to show the answer. */
export function useStillOpen() {
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  return open;
}

export function LinkedTask({
  task,
  onOpen,
}: {
  task: { id: string; identifier: string; title: string };
  onOpen?: () => void;
}) {
  const paths = useWorkspacePaths();
  return (
    <AppLink
      href={paths.issueDetail(issueRouteRef(task))}
      onClick={onOpen}
      className="flex min-w-0 items-center gap-2 rounded-card border px-3 py-2 text-label outline-none hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
    >
      <span className="shrink-0 font-medium text-muted-foreground tabular-nums">{task.identifier}</span>
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {task.title}
      </span>
      <ArrowUpRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    </AppLink>
  );
}

export function Waiting() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-2">
      <Skeleton className="h-10 w-full rounded-card" />
      <Skeleton className="h-10 w-full rounded-card" />
    </div>
  );
}

/** Nothing can be done here: says why, and leads on when there is somewhere to go. */
export function Refused({ children, onClose, action }: { children: ReactNode; onClose: () => void; action?: ReactNode }) {
  const { t } = useT("delivery");
  return (
    <>
      <p role="status" className="text-label text-muted-foreground">
        {children}
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t(($) => $.close)}
        </Button>
        {action}
      </DialogFooter>
    </>
  );
}

/** The server's own words under ours, when it said any. */
export function Failure({ error, children }: { error: unknown; children: ReactNode }) {
  const message = error instanceof Error ? error.message : "";
  return (
    <p role="alert" className="text-caption text-destructive">
      {children}
      {message && <span className="block">{message}</span>}
    </p>
  );
}
