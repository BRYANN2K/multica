import type { KeyboardEvent } from "react";
import { useWorkspacePaths, issueRouteRef } from "@multica/core/paths";
import type { Project } from "@multica/core/types";
import { GitPullRequest } from "@multica/ui/icons";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { cn } from "@multica/ui/lib/utils";
import { useT, useTimeAgo } from "@multica/views/i18n";
import { useStatusLabel } from "@multica/views/issues/utils/status-label";
import { AppLink } from "@multica/views/navigation";
import { useRestoredScrollRef } from "@multica/views/platform";
import { ProjectIcon } from "@multica/views/projects/components/project-icon";
import { followLink } from "../shared/open-tab";
import { TicketStateIcon } from "../tickets/ticket-card";
import { TicketLogo } from "../tickets/ticket-logo";
import { countStates, shortId, type LinkedTask, type TrackerGroup, type TrackerRow } from "./tracker-model";

/** Above the link that covers a row, with a click of its own. */
const OVER = "relative z-1";

export function TaskChip({ task, wsId }: { task: LinkedTask; wsId: string }) {
  const paths = useWorkspacePaths();
  const statusLabel = useStatusLabel(wsId);
  return (
    <AppLink
      href={paths.issueDetail(issueRouteRef(task))}
      newTabTitle={task.identifier}
      title={task.title}
      className={cn(OVER, "flex h-5 shrink-0 items-center gap-1 rounded-md border bg-background px-1.5 text-caption outline-none hover:bg-surface-hover focus-visible:ring-1 focus-visible:ring-ring")}
    >
      <span className="tabular-nums">{task.identifier}</span>
      <span className="text-muted-foreground @max-[34rem]/list:hidden">{statusLabel(task.status)}</span>
    </AppLink>
  );
}

export function PullChips({ row }: { row: TrackerRow }) {
  return row.ticket.pulls.map(({ id, url, draft }) => (
    <button
      key={id}
      type="button"
      title={id}
      onClick={() => followLink(url)}
      className={cn(OVER, "flex h-5 shrink-0 items-center gap-1 rounded-md px-1 text-caption tabular-nums outline-none hover:bg-surface-hover focus-visible:ring-1 focus-visible:ring-ring", draft ? "text-muted-foreground" : "text-success")}
    >
      <GitPullRequest aria-hidden className="size-3" />
      {id.slice(id.indexOf("#"))}
    </button>
  ));
}

export interface TrackerListProps {
  wsId: string;
  groups: readonly TrackerGroup[];
  by: "person" | "project";
  projects: readonly Project[];
  current: string | null;
  checked: ReadonlySet<string>;
  onRead: (key: string) => void;
  onCheck: (keys: readonly string[], on: boolean) => void;
  className?: string;
}

export function TrackerList({ wsId, groups, by, projects, current, checked, onRead, onCheck, className }: TrackerListProps) {
  const { t } = useT("workbench");
  const { t: ti } = useT("issues");
  const timeAgo = useTimeAgo();
  const scrollRef = useRestoredScrollRef("tracker");
  // One column for all: capitals are wider than the digits `ch` measures.
  const idWidth = Math.ceil(Math.max(0, ...groups.flatMap(({ rows }) => rows.map(({ ticket }) => shortId(ticket).length))) * 1.15);
  const order = groups.flatMap(({ rows }) => rows.map(({ key }) => key));

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const at = order.indexOf(current ?? "");
    const by = event.key === "ArrowDown" || event.key === "j" ? 1 : event.key === "ArrowUp" || event.key === "k" ? -1 : 0;
    const key = by ? order[at < 0 ? 0 : at + by] : null;
    if (by) {
      event.preventDefault();
      event.stopPropagation();
      if (!key) return;
      onRead(key);
      event.currentTarget.querySelector<HTMLElement>(`[data-tracker-row="${CSS.escape(key)}"] [data-tracker-title]`)?.focus();
    } else if (event.key === "x" && current && at >= 0) {
      event.preventDefault();
      event.stopPropagation();
      onCheck([current], !checked.has(current));
    }
  };

  return (
    <div ref={scrollRef} onKeyDown={onKeyDown} className={cn("@container/list min-h-0 min-w-0 flex-1 overflow-y-auto", className)}>
      {groups.map((group) => {
        const project = by === "project" ? projects.find(({ id }) => id === group.key) : undefined;
        const name = by === "person" ? group.key || t(($) => $.tickets.unassigned) : (project?.title ?? t(($) => $.tracker.no_project));
        const all = group.rows.every(({ key }) => checked.has(key));
        const some = group.rows.some(({ key }) => checked.has(key));
        return (
          <section key={group.key} aria-label={name}>
            <h2 className="sticky top-0 z-10 flex h-8 items-center gap-2 border-b bg-muted px-3 text-label font-medium">
              <Checkbox
                aria-label={t(($) => $.tracker.choose_all, { name })}
                checked={all}
                indeterminate={some && !all}
                onCheckedChange={(on) => onCheck(group.rows.map(({ key }) => key), on)}
              />
              {project ? <ProjectIcon project={project} /> : null}
              <span className="max-w-3/5 shrink-0 truncate">{name}</span>
              <span className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap text-caption font-normal text-muted-foreground">
                {countStates(group.rows).map(([kind, count]) => (
                  <span key={kind}>
                    {ti(($) => $.status[kind])} <span className="tabular-nums">{count}</span>
                  </span>
                ))}
              </span>
            </h2>
            <ul>
              {group.rows.map((row) => {
                const { ticket, key, tasks } = row;
                const isCurrent = key === current;
                return (
                  <li
                    key={key}
                    data-tracker-row={key}
                    className={cn("relative flex h-9 items-center gap-2 border-b px-3 text-body", isCurrent ? "bg-surface-selected" : "hover:bg-surface-hover")}
                  >
                    <Checkbox
                      aria-label={t(($) => $.tracker.choose_ticket, { ticket: ticket.id })}
                      className="z-1"
                      checked={checked.has(key)}
                      onCheckedChange={(on) => onCheck([key], on)}
                    />
                    <span title={ticket.state.name} className={cn(OVER, "flex shrink-0")}>
                      <TicketStateIcon state={ticket.state} />
                    </span>
                    <TicketLogo provider={ticket.provider} className="size-3" />
                    <span style={{ width: `${idWidth}ch` }} className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{shortId(ticket)}</span>
                    <button
                      type="button"
                      data-tracker-title
                      aria-current={isCurrent || undefined}
                      title={ticket.title}
                      onClick={() => onRead(key)}
                      className="min-w-0 flex-1 truncate text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                    >
                      {ticket.title}
                    </button>
                    <PullChips row={row} />
                    {tasks.map((task) => (
                      <TaskChip key={task.id} task={task} wsId={wsId} />
                    ))}
                    {tasks.length === 0 && by === "project" && ticket.assignee ? (
                      <span className="max-w-28 shrink-0 truncate text-caption text-muted-foreground">
                        {ticket.mine ? t(($) => $.tracker.you) : ticket.assignee.name}
                      </span>
                    ) : null}
                    <span className="w-20 shrink-0 truncate text-right text-caption text-muted-foreground @max-[34rem]/list:hidden">{timeAgo(ticket.updatedAt)}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
