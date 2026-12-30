"use client";

import { queryOptions, useQueries } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueKeys } from "@multica/core/issues/queries";
import type { IssueWorkflow, ProjectActivityEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { useStatusLabel } from "../../../issues/utils/status-label";
import { CardLink, ROW_LINK } from "./card-link";
import { useClock } from "./plan-text";

const LINES = 8;
/** Enough of the newest changes to find the reader's last one. */
const READ = 30;

type Kind = "ready" | "done" | "back" | "agent" | "status";

/** What a change of step means for the reader. */
export function logKind(entry: ProjectActivityEntry, workflow: IssueWorkflow | null, userId: string | null, isDone: (status: string) => boolean): { kind: Kind; agentId?: string; to: string } | null {
  if (entry.action !== "status_changed") return null;
  const from = String(entry.details.from ?? "");
  const to = String(entry.details.to ?? "");
  if (!to) return null;
  if (isDone(to)) return { kind: "done", to };
  const steps = workflow?.steps ?? [];
  const at = steps.findIndex((s) => s.status_key === to);
  const handler = steps[at]?.handler;
  if (handler?.type === "member" && handler.id === userId) return { kind: "ready", to };
  if (handler?.type === "agent" && handler.id) {
    const before = steps.findIndex((s) => s.status_key === from);
    return { kind: before > at ? "back" : "agent", agentId: handler.id, to };
  }
  return { kind: "status", to };
}

/** One page of a project's changes. Under the table keys, so each change of a card refreshes it. */
function changesOptions(wsId: string, projectId: string) {
  return queryOptions({
    queryKey: [...issueKeys.tableAll(wsId), "plan-log", projectId] as const,
    queryFn: () => api.listProjectActivity(projectId, { limit: READ }),
  });
}

/** The last changes of step, since the reader's own last one when it is known. */
export function PlanLog({ projects }: { projects: readonly { id: string; workflow: IssueWorkflow | null }[] }) {
  const { t } = useT("plan");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const clock = useClock();
  const { getAgentName } = useActorName();
  const statusLabel = useStatusLabel(wsId);
  const { categoryOf } = useIssueStatuses(wsId);
  const results = useQueries({ queries: projects.map((p) => changesOptions(wsId, p.id)) });

  const entries = results
    .flatMap((r, i) => (r.data?.entries ?? []).map((entry) => ({ entry, workflow: projects[i]!.workflow })))
    .sort((a, b) => Date.parse(b.entry.created_at) - Date.parse(a.entry.created_at));
  const own = entries.findIndex(({ entry }) => entry.actor_type === "member" && entry.actor_id === userId);
  const since = own > 0 ? entries[own]!.entry.created_at : null;
  const lines = (since ? entries.slice(0, own) : entries).flatMap(({ entry, workflow }) => {
    const kind = logKind(entry, workflow, userId, (s) => ["done", "closed"].includes(categoryOf(s)));
    return kind ? [{ entry, ...kind }] : [];
  });
  const failed = results.some((r) => r.isError && !r.data);
  if (lines.length === 0 && !failed) return null;

  const text = ({ entry, kind, agentId, to }: (typeof lines)[number]) => {
    const card = entry.issue_identifier;
    if (kind === "ready") return t(($) => $.log.ready, { card });
    if (kind === "done") return t(($) => $.log.done, { card, status: statusLabel(to) });
    if (kind === "back") return t(($) => $.log.back, { card, agent: getAgentName(agentId!) });
    if (kind === "agent") return t(($) => $.log.agent, { card, agent: getAgentName(agentId!) });
    return t(($) => $.log.status, { card, status: statusLabel(to) });
  };

  return (
    <section aria-label={t(($) => $.log.title)} className="overflow-hidden rounded-card border bg-card shadow-surface">
      <h2 className="flex flex-wrap items-baseline gap-x-2 border-b px-4 py-3 text-body font-semibold">
        {since ? t(($) => $.log.since, { time: clock(since) }) : t(($) => $.log.title)}
        {since && <span className="font-normal text-muted-foreground">{t(($) => $.log.since_hint)}</span>}
      </h2>
      {failed && <p className="px-4 pt-3 text-caption text-muted-foreground">{t(($) => $.log.failed)}</p>}
      <ol className="space-y-3 px-4 py-3">
        {lines.slice(0, LINES).map((line) => (
          <li key={line.entry.id} data-plan-log={line.kind} className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-body">
            <time dateTime={line.entry.created_at} className="tabular-nums text-muted-foreground">
              {clock(line.entry.created_at)}
            </time>
            <CardLink
              card={{ id: line.entry.issue_id, identifier: line.entry.issue_identifier }}
              className={cn(ROW_LINK, line.kind === "done" && "text-success", line.kind === "back" && "text-destructive")}
            >
              {text(line)}
            </CardLink>
          </li>
        ))}
      </ol>
    </section>
  );
}
