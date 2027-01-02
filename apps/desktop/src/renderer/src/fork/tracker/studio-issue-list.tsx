// The issues of Linear and GitHub, one line each. Only the lines in view are drawn.

import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Project } from "@multica/core/types";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { cn } from "@multica/ui/lib/utils";
import { useT, useTimeAgo } from "@multica/views/i18n";
import { ProjectIcon } from "@multica/views/projects/components/project-icon";
import { TicketLogo } from "../tickets/ticket-logo";
import { PullChips, TaskChip } from "./tracker-list";
import { shortId, type TrackerGroup, type TrackerRow } from "./tracker-model";

const ROW = 36;

type Line = { key: string; row: TrackerRow } | { key: string; group: TrackerGroup };

export function StudioIssueList({
  wsId,
  groups,
  by,
  projects,
  current,
  checked,
  focus,
  onRead,
  onCheck,
  className,
}: {
  wsId: string;
  groups: readonly TrackerGroup[];
  by: "person" | "project";
  projects: readonly Project[];
  current: string | null;
  checked: ReadonlySet<string>;
  /** Set by the keys: the focus follows the row they moved to. */
  focus: MutableRefObject<boolean>;
  onRead: (key: string) => void;
  onCheck: (keys: readonly string[], on: boolean) => void;
  className?: string;
}) {
  const { t } = useT("workbench");
  const scroller = useRef<HTMLDivElement>(null);
  // One project needs no name over its issues; a person always does.
  const named = groups.length > 1 || by === "person";
  const lines = useMemo(
    () =>
      groups.flatMap((group): Line[] => [
        ...(named ? [{ key: `group:${group.key}`, group }] : []),
        ...group.rows.map((row) => ({ key: row.key, row })),
      ]),
    [groups, named],
  );
  const idWidth = useMemo(
    () => Math.ceil(groups.reduce((most, { rows }) => rows.reduce((n, { ticket }) => Math.max(n, shortId(ticket).length), most), 0) * 1.1),
    [groups],
  );
  const list = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    getItemKey: (i) => lines[i]!.key,
    overscan: 8,
    initialRect: { width: 560, height: 700 },
  });
  const at = lines.findIndex(({ key }) => key === current);
  useEffect(() => {
    if (at >= 0) list.scrollToIndex(at, { align: "auto" });
  }, [at, list]);
  useEffect(() => {
    if (!focus.current || !current) return;
    const title = scroller.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(current)}"] [data-tracker-title]`);
    if (!title) return;
    focus.current = false;
    title.focus({ preventScroll: true });
  });

  const nameOf = (group: TrackerGroup) =>
    by === "person"
      ? group.key || t(($) => $.tickets.unassigned)
      : (projects.find(({ id }) => id === group.key)?.title ?? t(($) => $.tracker.no_project));

  return (
    <div ref={scroller} className={cn("@container/list min-h-0 overflow-y-auto px-2 py-1.5", className)}>
      <ul className="relative" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map((item) => {
          const line = lines[item.index]!;
          return (
            <li key={item.key} className="absolute inset-x-0 top-0" style={{ height: ROW, transform: `translateY(${item.start}px)` }}>
              {"group" in line ? (
                <Heading group={line.group} name={nameOf(line.group)} project={by === "project" ? projects.find(({ id }) => id === line.group.key) : undefined} checked={checked} onCheck={onCheck} />
              ) : (
                <Row wsId={wsId} row={line.row} idWidth={idWidth} by={by} active={line.key === current} checked={checked.has(line.key)} onRead={onRead} onCheck={onCheck} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Heading({
  group,
  name,
  project,
  checked,
  onCheck,
}: {
  group: TrackerGroup;
  name: string;
  project: Project | undefined;
  checked: ReadonlySet<string>;
  onCheck: (keys: readonly string[], on: boolean) => void;
}) {
  const { t } = useT("workbench");
  const chosen = group.rows.filter(({ key }) => checked.has(key)).length;
  return (
    <h2 className="flex h-full items-center gap-3 px-2.5 text-caption font-medium text-muted-foreground">
      <Checkbox
        aria-label={t(($) => $.tracker.choose_all, { name })}
        checked={chosen === group.rows.length}
        indeterminate={chosen > 0 && chosen < group.rows.length}
        onCheckedChange={(on) => onCheck(group.rows.map(({ key }) => key), on)}
      />
      {project ? <ProjectIcon project={project} /> : null}
      <span className="min-w-0 truncate">{name}</span>
      <span className="tabular-nums">{group.rows.length}</span>
    </h2>
  );
}

function Row({
  wsId,
  row,
  idWidth,
  by,
  active,
  checked,
  onRead,
  onCheck,
}: {
  wsId: string;
  row: TrackerRow;
  idWidth: number;
  by: "person" | "project";
  active: boolean;
  checked: boolean;
  onRead: (key: string) => void;
  onCheck: (keys: readonly string[], on: boolean) => void;
}) {
  const { t } = useT("workbench");
  const timeAgo = useTimeAgo();
  const { ticket, key, tasks } = row;
  return (
    <div
      data-row-key={key}
      className={cn("relative flex h-full items-center gap-3 rounded-lg px-2.5 text-label", active ? "bg-surface-selected" : "hover:bg-surface-hover")}
    >
      <Checkbox aria-label={t(($) => $.tracker.choose_ticket, { ticket: ticket.id })} className="z-1" checked={checked} onCheckedChange={(on) => onCheck([key], on)} />
      <TicketLogo provider={ticket.provider} />
      <span style={{ width: `${idWidth}ch` }} className="shrink-0 font-mono text-caption whitespace-nowrap text-muted-foreground">
        {shortId(ticket)}
      </span>
      <button
        type="button"
        data-tracker-title
        aria-current={active || undefined}
        tabIndex={active ? 0 : -1}
        title={ticket.title}
        onClick={() => onRead(key)}
        className="min-w-0 flex-1 truncate text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:inset-ring-2 focus-visible:after:inset-ring-ring"
      >
        {ticket.title}
      </button>
      <PullChips row={row} />
      {tasks.map((task) => (
        <TaskChip key={task.id} task={task} wsId={wsId} />
      ))}
      {tasks.length === 0 && by === "project" && ticket.assignee ? (
        <span className="max-w-24 shrink-0 truncate text-caption text-muted-foreground">{ticket.mine ? t(($) => $.tracker.you) : ticket.assignee.name}</span>
      ) : null}
      <span className="shrink-0 text-right text-caption text-muted-foreground @max-[24rem]/list:hidden">{timeAgo(ticket.updatedAt)}</span>
    </div>
  );
}
