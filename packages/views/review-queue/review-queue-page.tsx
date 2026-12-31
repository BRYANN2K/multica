"use client";

// Review is a queue first: what waits for the person, oldest first. Opening one
// shows its changes; the files of this computer are a second view. After a
// verdict, the next one is offered.

import { useEffect, type ReactNode } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useReviewQueueStore } from "@multica/core/review-queue";
import { GitPullRequest, X } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { useT } from "../i18n";
import { nextAfter, type QueueEntry } from "./queue-model";
import { QueueList, type LocalChanges } from "./queue-list";
import { QueueMenu } from "./queue-menu";
import { useReviewQueue } from "./use-review-queue";
import { WebPullDetail } from "./web-pull-detail";

export interface ReviewSelection {
  issueId: string;
  /** `owner/name#12`. Absent: the one of the task to read. */
  pullKey: string | null;
}

export interface ReviewQueuePageProps {
  selected: ReviewSelection | null;
  onSelect: (selection: ReviewSelection) => void;
  view: "queue" | "local";
  onView: (view: "queue" | "local") => void;
  /** The app's own reading of the code, with the queue in its left column. */
  renderPull?: (args: ReviewSelection & { queue: ReactNode; onVerdict: () => void }) => ReactNode;
  /** Changes that are only on this computer, with the queue in its left column. */
  renderLocal?: (queue: ReactNode) => ReactNode;
  /** What there is on this computer, in a few words. */
  localDetail?: string;
}

export function ReviewQueuePage({
  selected,
  onSelect,
  view,
  onView,
  renderPull,
  renderLocal,
  localDetail = "",
}: ReviewQueuePageProps) {
  const { t } = useT("review");
  const wsId = useWorkspaceId();
  const queue = useReviewQueue(wsId);
  const given = useReviewQueueStore((s) => s.given);
  const { give, clearGiven } = useReviewQueueStore.getState();
  const all = [...queue.waiting, ...queue.soon];
  const entry = selected
    ? (all.find((one) => one.issueId === selected.issueId && (!selected.pullKey || one.pullKey === selected.pullKey)) ?? null)
    : null;
  const first = queue.waiting[0] ?? queue.soon[0];
  // The first of the queue is chosen once: what is on screen must not change
  // under the reader when the order does.
  const choose = view === "queue" && !selected && !queue.loading && first ? first : null;
  useEffect(() => {
    if (choose) onSelect({ issueId: choose.issueId, pullKey: choose.pullKey });
  }, [choose?.key]); // oxlint-disable-line react-hooks/exhaustive-deps

  const local: LocalChanges | undefined = renderLocal
    ? { detail: localDetail, active: view === "local", onOpen: () => onView("local") }
    : undefined;
  const open = (one: QueueEntry) => {
    clearGiven();
    onView("queue");
    onSelect({ issueId: one.issueId, pullKey: one.pullKey });
  };
  const list = (className?: string, close?: () => void) => (
    <QueueList
      queue={queue}
      selected={view === "queue" ? (entry?.key ?? null) : null}
      onSelect={(one) => {
        close?.();
        open(one);
      }}
      local={
        local && {
          ...local,
          onOpen: () => {
            close?.();
            local.onOpen();
          },
        }
      }
      className={className}
    />
  );
  // Eight entries are seen whole where the column fits. In a narrow window, or a
  // place too thin for it, the menu takes its place.
  const embedded = list("max-h-[37rem] shrink-0 border-b max-[1100px]:hidden @max-2xl/review:hidden");
  const menu = (
    <QueueMenu
      count={queue.waiting.length}
      current={view === "local" ? t(($) => $.queue.local) : (entry?.title ?? "")}
      list={(close) => list("max-h-[min(38.5rem,70dvh)]", close)}
      className="min-[1100px]:@2xl/review:hidden"
    />
  );

  if (queue.loading) return <Loading />;
  if (queue.failed) {
    return (
      <Center title={t(($) => $.queue.failed)}>
        <Button size="sm" variant="outline" onClick={queue.retry}>
          {t(($) => $.queue.retry)}
        </Button>
      </Center>
    );
  }
  if (view === "local" && renderLocal) {
    return (
      <div className="@container/review flex h-full min-h-0 flex-col">
        {menu}
        <div className="min-h-0 flex-1">{renderLocal(embedded)}</div>
      </div>
    );
  }
  if (!selected && !first) {
    return (
      <Center title={t(($) => $.queue.empty)} icon>
        {local ? (
          <Button size="sm" variant="outline" onClick={local.onOpen}>
            {t(($) => $.queue.local)}
          </Button>
        ) : null}
      </Center>
    );
  }

  const verdictHere = !!given && given.issueId === selected?.issueId;
  const next = verdictHere ? nextAfter(queue, entry?.key ?? null) : null;
  const onVerdict = () => {
    if (selected) give({ issueId: selected.issueId, pullKey: entry?.pullKey ?? selected.pullKey ?? "" });
  };

  return (
    <div className="@container/review flex h-full min-h-0 flex-col">
      {menu}
      {verdictHere ? (
        <div role="status" className="flex min-h-11 shrink-0 items-center gap-3 border-b bg-muted/50 px-4 py-1.5 text-label">
          <span className="min-w-0 flex-1 truncate">
            {next ? t(($) => $.next.offer, { title: next.title }) : t(($) => $.next.none)}
          </span>
          {next ? (
            <Button size="sm" onClick={() => open(next)}>
              {t(($) => $.next.open)}
            </Button>
          ) : null}
          <IconButton size="icon-xs" label={t(($) => $.next.dismiss)} onClick={clearGiven}>
            <X />
          </IconButton>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        {!selected ? (
          <Loading />
        ) : renderPull ? (
          renderPull({ ...selected, queue: embedded, onVerdict })
        ) : (
          <div className="flex h-full min-h-0">
            {list("w-72 shrink-0 border-r max-[1100px]:hidden @max-2xl/review:hidden")}
            <div className="flex min-w-0 flex-1">
              <WebPullDetail
                key={`${selected.issueId}:${selected.pullKey}`}
                issueId={selected.issueId}
                entry={entry}
                pullKey={selected.pullKey}
                onVerdict={onVerdict}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-72 shrink-0 flex-col gap-2 border-r p-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-6">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-48 w-full" />
      </div>
    </div>
  );
}

function Center({ title, icon, children }: { title: string; icon?: boolean; children?: ReactNode }) {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 p-6 text-center">
      {icon ? <GitPullRequest className="size-5 text-faint-foreground" /> : null}
      <p className="text-label font-medium">{title}</p>
      {children}
    </div>
  );
}
