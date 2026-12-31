"use client";

// The left column of Review: what waits, what comes soon, and the way to the
// changes that are only on this computer. Only the rows in view are drawn.

import { useEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useActorName } from "@multica/core/workspace/hooks";
import { FileCode } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { useT, useTimeAgo } from "../i18n";
import { checkState, hasConflicts, type Queue, type QueueEntry } from "./queue-model";

type Row = { kind: "head"; key: "waiting" | "soon" } | { kind: "entry"; entry: QueueEntry };

const HEAD_HEIGHT = 30;
const ENTRY_HEIGHT = 56;

export interface LocalChanges {
  /** What there is, in a few words. Empty while unknown. */
  detail: string;
  active: boolean;
  onOpen: () => void;
}

export function QueueList({
  queue,
  selected,
  onSelect,
  local,
  className,
}: {
  queue: Queue;
  /** Key of the entry on screen. */
  selected: string | null;
  onSelect: (entry: QueueEntry) => void;
  /** Absent where the app reads no folder. */
  local?: LocalChanges;
  className?: string;
}) {
  const { t } = useT("review");
  const rows = useMemo<Row[]>(
    () => [
      ...(queue.waiting.length > 0 ? [{ kind: "head" as const, key: "waiting" as const }] : []),
      ...queue.waiting.map((entry) => ({ kind: "entry" as const, entry })),
      ...(queue.soon.length > 0 ? [{ kind: "head" as const, key: "soon" as const }] : []),
      ...queue.soon.map((entry) => ({ kind: "entry" as const, entry })),
    ],
    [queue],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => (rows[index]!.kind === "head" ? HEAD_HEIGHT : ENTRY_HEIGHT),
    getItemKey: (index) => {
      const row = rows[index]!;
      return row.kind === "head" ? row.key : row.entry.key;
    },
    overscan: 6,
    // Drawn before the column is measured, and where nothing measures (tests).
    initialRect: { width: 280, height: 600 },
  });

  const at = rows.findIndex((row) => row.kind === "entry" && row.entry.key === selected);
  useEffect(() => {
    if (at >= 0) list.scrollToIndex(at, { align: "auto" });
  }, [at, list]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const from = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
    if (!from) return;
    const by = event.key === "ArrowDown" ? 1 : -1;
    let index = Number(from.dataset.index) + by;
    while (rows[index]?.kind === "head") index += by;
    if (!rows[index]) return;
    event.preventDefault();
    list.scrollToIndex(index, { align: "auto" });
    requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>(`[data-index="${index}"] button`)?.focus());
  };

  return (
    <nav aria-label={t(($) => $.queue.label)} className={cn("flex min-h-0 flex-col", className)}>
      <div ref={scroller} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto px-2 pt-1">
        <div className="relative w-full" style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map((item) => {
            const row = rows[item.index]!;
            return (
              <div
                key={item.key}
                data-index={item.index}
                className="absolute inset-x-0 top-0"
                style={{ height: item.size, transform: `translateY(${item.start}px)` }}
              >
                {row.kind === "head" ? (
                  <Head>{t(($) => $.queue[row.key])}</Head>
                ) : (
                  <Entry entry={row.entry} active={row.entry.key === selected} onSelect={onSelect} />
                )}
              </div>
            );
          })}
        </div>
      </div>
      {local ? (
        <div className="shrink-0 px-2 pb-2">
          <Head>{t(($) => $.queue.here)}</Head>
          <button type="button" aria-current={local.active} onClick={local.onOpen} className={cn(ROW, local.active && "bg-muted hover:bg-muted")}>
            <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
              <FileCode className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-label font-medium">{t(($) => $.queue.local)}</span>
              {local.detail ? <span className="block truncate text-caption text-muted-foreground">{local.detail}</span> : null}
            </span>
          </button>
        </div>
      ) : null}
    </nav>
  );
}

const ROW =
  "flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

const Head = ({ children }: { children: ReactNode }) => (
  <h2 className="flex h-[30px] items-center px-2 text-caption text-muted-foreground">{children}</h2>
);

function Entry({ entry, active, onSelect }: { entry: QueueEntry; active: boolean; onSelect: (entry: QueueEntry) => void }) {
  const { t } = useT("review");
  const { getActorName } = useActorName();
  const timeAgo = useTimeAgo();
  const who = entry.author ? getActorName(entry.author.type, entry.author.id) : (entry.pr?.author_login ?? "");
  const facts = useEntryFacts(entry);
  return (
    <button
      type="button"
      aria-current={active}
      title={[entry.identifier, entry.title, who].filter(Boolean).join("\n")}
      onClick={() => onSelect(entry)}
      className={cn(ROW, "h-[54px]", active && "bg-muted hover:bg-muted")}
    >
      {entry.author ? (
        <ActorAvatar actorType={entry.author.type} actorId={entry.author.id} size="md" className="mt-0.5 shrink-0" profileLink={false} />
      ) : (
        <span aria-hidden className="mt-0.5 size-6 shrink-0 rounded-full bg-muted" />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-label font-medium">{entry.title}</span>
          <span className="shrink-0 text-micro text-faint-foreground tabular-nums">
            {timeAgo(new Date(entry.since).toISOString())}
          </span>
        </span>
        <span className="block truncate text-caption text-muted-foreground tabular-nums">
          <span>#{entry.summary.number}</span>
          {who ? <span className="sr-only">{t(($) => $.queue.by, { name: who })}</span> : null}
          {facts.map((fact) => (
            <span key={fact.text} className={fact.className}>
              {" · "}
              {fact.text}
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}

/** State, checks, conflicts and size, as far as they are known. */
export function useEntryFacts(entry: Pick<QueueEntry, "pr" | "working" | "summary">): { text: string; className?: string }[] {
  const { t } = useT("review");
  const { pr } = entry;
  const checks = checkState(pr);
  const facts: { text: string; className?: string }[] = [];
  if (entry.summary.state === "draft") facts.push({ text: t(($) => $.queue.draft) });
  if (entry.working) facts.push({ text: t(($) => $.queue.working) });
  if (hasConflicts(pr)) facts.push({ text: t(($) => $.queue.conflicts), className: "text-warning" });
  if (checks.state === "failed") facts.push({ text: t(($) => $.queue.checks_failed, { count: checks.failed }), className: "text-destructive" });
  else if (checks.state === "running") facts.push({ text: t(($) => $.queue.checks_running, { passed: checks.passed, total: checks.total }) });
  else if (checks.state === "passed") facts.push({ text: t(($) => $.queue.checks_passed, { count: checks.total }), className: "text-success" });
  if (pr && (pr.additions !== undefined || pr.deletions !== undefined)) {
    facts.push({ text: `+${pr.additions ?? 0} −${pr.deletions ?? 0}` });
  }
  return facts;
}
