"use client";

// What changed, day by day, in one project or all of them: "yesterday on this
// project" has an answer. Each project pages on its own, so a day is only shown
// once every project was read back to it.

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueWorkflowListOptions, resolveProjectWorkflow } from "@multica/core/issue-workflows/queries";
import { issueKeys } from "@multica/core/issues/queries";
import type { Project, ProjectActivityEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { cn } from "@multica/ui/lib/utils";
import { useViewingTimezone } from "../../../common/use-viewing-timezone";
import { useLocale, useT } from "../../../i18n";
import { useStatusLabel } from "../../../issues/utils/status-label";
import { CardLink, ROW_LINK } from "./card-link";
import { logKind } from "./plan-log";

const PAGE = 100;
const ALL = "all";

/** A project still to read, and where from; no cursor for its first page. */
type Next = readonly [projectId: string, before: string | undefined];

async function readChanges(asked: readonly Next[]) {
  const answers = await Promise.allSettled(asked.map(([id, before]) => api.listProjectActivity(id, { before, limit: PAGE })));
  if (answers.length > 0 && answers.every((a) => a.status === "rejected")) throw (answers[0] as PromiseRejectedResult).reason;
  const entries: (ProjectActivityEntry & { project: string })[] = [];
  const next: Next[] = [];
  let failed = false;
  answers.forEach((answer, i) => {
    const [project, before] = asked[i]!;
    if (answer.status === "rejected") {
      failed = true;
      next.push([project, before]);
      return;
    }
    for (const entry of answer.value.entries) entries.push({ ...entry, project });
    if (answer.value.next_cursor) next.push([project, answer.value.next_cursor]);
  });
  return { entries, next, failed };
}

/** `YYYY-MM-DD` in the reader's time zone, to group by day. */
function useDayKey(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (at: number) => format.format(at);
}

const dayBefore = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export function DoneLog({
  projects,
  project,
  onProject,
  now,
}: {
  projects: readonly Project[];
  /** The one project read, or null for all of them. */
  project: string | null;
  onProject: (project: string | null) => void;
  now: number;
}) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const locale = useLocale();
  const timeZone = useViewingTimezone();
  const dayKey = useDayKey(timeZone);
  const { getAgentName } = useActorName();
  const statusLabel = useStatusLabel(wsId);
  const { categoryOf } = useIssueStatuses(wsId);
  const { data: workflows } = useQuery(issueWorkflowListOptions(wsId));

  const chosen = projects.find((p) => p.id === project) ?? null;
  const ids = chosen ? [chosen.id] : projects.map((p) => p.id);
  // Under the table keys, so each change of a task refreshes it.
  const log = useInfiniteQuery({
    queryKey: [...issueKeys.tableAll(wsId), "done-log", ...ids],
    queryFn: ({ pageParam }) => readChanges(pageParam),
    initialPageParam: ids.map((id): Next => [id, undefined]),
    getNextPageParam: (last) => (last.next.length > 0 ? last.next : undefined),
    enabled: ids.length > 0,
  });
  const current = dayKey(now);

  const entries = log.data?.pages.flatMap((page) => page.entries) ?? [];
  const last = log.data?.pages.at(-1);
  // Older than the oldest read of a project with more to read, a day has holes.
  let horizon = 0;
  for (const [id] of last?.next ?? []) {
    const oldest = Math.min(...entries.filter((e) => e.project === id).map((e) => Date.parse(e.created_at)));
    if (Number.isFinite(oldest)) horizon = Math.max(horizon, oldest);
  }
  const workflowOf = new Map(projects.map((p) => [p.id, resolveProjectWorkflow(workflows, p)]));
  const titles = new Map(projects.map((p) => [p.id, p.title]));
  const isDone = (status: string) => ["done", "closed"].includes(categoryOf(status));

  const days = new Map<string, { entry: (typeof entries)[number]; kind: NonNullable<ReturnType<typeof logKind>> }[]>();
  for (const entry of entries.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    const at = Date.parse(entry.created_at);
    if (at < horizon) break;
    const kind = logKind(entry, workflowOf.get(entry.project) ?? null, userId, isDone);
    if (!kind) continue;
    const key = dayKey(at);
    const day = days.get(key);
    if (day) day.push({ entry, kind });
    else days.set(key, [{ entry, kind }]);
  }

  const dayName = (key: string) => {
    if (key === current) return t(($) => $.history.today);
    if (key === dayBefore(current)) return t(($) => $.history.yesterday);
    return new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(key.slice(0, 4) === current.slice(0, 4) ? {} : { year: "numeric" }),
    }).format(new Date(`${key}T00:00:00Z`));
  };
  const hour = new Intl.DateTimeFormat(locale, { timeZone, hour: "2-digit", minute: "2-digit" });

  const text = (entry: ProjectActivityEntry, { kind, agentId, to }: NonNullable<ReturnType<typeof logKind>>) => {
    const card = entry.issue_identifier;
    if (kind === "ready") return tPlan(($) => $.log.ready, { card });
    if (kind === "done") return tPlan(($) => $.log.done, { card, status: statusLabel(to) });
    if (kind === "back") return tPlan(($) => $.log.back, { card, agent: getAgentName(agentId!) });
    if (kind === "agent") return tPlan(($) => $.log.agent, { card, agent: getAgentName(agentId!) });
    return tPlan(($) => $.log.status, { card, status: statusLabel(to) });
  };

  const failed = log.isError || !!last?.failed;
  const filterLabel = chosen?.title ?? t(($) => $.filter.all);
  return (
    <section aria-label={t(($) => $.history.title)} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-body font-semibold">{t(($) => $.history.title)}</h2>
        {projects.length > 1 && (
          <Select
            items={[{ value: ALL, label: t(($) => $.filter.all) }, ...projects.map((p) => ({ value: p.id, label: p.title }))]}
            value={chosen?.id ?? ALL}
            onValueChange={(next) => next && onProject(next === ALL ? null : next)}
          >
            <SelectTrigger size="sm" aria-label={t(($) => $.filter.label)} title={filterLabel} className="max-w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t(($) => $.filter.all)}</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {failed && (
        <p role="alert" className="flex items-center gap-3 text-caption text-muted-foreground">
          {t(($) => $.history.failed)}
          <Button size="sm" variant="outline" onClick={() => void (log.isError ? log.refetch() : log.fetchNextPage())}>
            {tPlan(($) => $.retry)}
          </Button>
        </p>
      )}
      {days.size === 0 && !failed && !log.isLoading && !log.hasNextPage && (
        <p className="text-body text-muted-foreground">{t(($) => $.history.empty)}</p>
      )}
      {[...days].map(([key, lines]) => (
        <div key={key} data-pilot-day={key}>
          <h3 className="mb-2 text-caption text-muted-foreground first-letter:uppercase">{dayName(key)}</h3>
          <ol className="divide-y rounded-card border bg-card shadow-surface">
            {lines.map(({ entry, kind }) => (
              <li key={entry.id} data-plan-log={kind.kind} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-4 py-3 text-body">
                <time dateTime={entry.created_at} className="text-muted-foreground tabular-nums">
                  {hour.format(Date.parse(entry.created_at))}
                </time>
                <div className="min-w-0">
                  <CardLink
                    card={{ id: entry.issue_id, identifier: entry.issue_identifier }}
                    className={cn(ROW_LINK, kind.kind === "done" && "text-success", kind.kind === "back" && "text-destructive")}
                  >
                    {text(entry, kind)}
                  </CardLink>
                  <p className="truncate text-caption text-muted-foreground" title={entry.issue_title}>
                    {[entry.issue_title, chosen ? null : titles.get(entry.project)].filter(Boolean).join(", ")}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      ))}
      {log.hasNextPage && (
        <div>
          <Button size="sm" variant="outline" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
            {t(($) => $.history.older)}
          </Button>
        </div>
      )}
    </section>
  );
}
