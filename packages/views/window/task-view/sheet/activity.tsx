"use client";

/** What happened to a task. Its comments are read and written in the chat. */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { useStatusLabel } from "../../../issues/utils/status-label";
import { issueAttachmentsOptions, issueTasksOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { deliverableInventoryFromAttachments } from "@multica/core/attachments/deliverables";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { ArrowRight, MessageSquare } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useLocale, useT, useTimeAgo } from "../../../i18n";
import { formatActivity } from "../../../issues/components/activity-text";
import { WorkflowHistoryDialog } from "../../../issues/components/workflow-history-dialog";
import { AppLink, useNavigation } from "../../../navigation";
import { SheetSection } from "./section";

const SHOWN = 5;

export function Activity({ issue, guest, onOpenChat }: { issue: Issue; guest: boolean; onOpenChat?: () => void }) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const locale = useLocale();
  const timeAgo = useTimeAgo();
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { getActorName } = useActorName();
  const statusName = useStatusLabel(wsId);
  const query = useQuery(issueTimelineOptions(issue.id));
  const { data: tasks } = useQuery({ ...issueTasksOptions(issue.id), enabled: !guest });
  const { data: attachments } = useQuery(issueAttachmentsOptions(issue.id));
  const [all, setAll] = useState(false);
  const timeline = query.data ?? [];
  const events = timeline.filter((e) => e.type === "activity").sort((a, b) => b.created_at.localeCompare(a.created_at));
  const comments = timeline.filter((e) => e.type === "comment" && !e.deleted_at).length;
  const page = paths.issueDetail(issueRouteRef(issue));
  const row = "flex min-w-0 items-center gap-2 px-3 py-2 text-label";
  const chat = (
    <>
      <MessageSquare aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-left">{t(($) => $.task_sheet.comments, { count: comments })}</span>
    </>
  );

  return (
    <SheetSection
      title={issues(($) => $.detail.activity_section)}
      loading={query.isPending}
      onRetry={query.isError ? () => void query.refetch() : undefined}
      actions={
        query.data ? (
          <WorkflowHistoryDialog
            issue={issue}
            timeline={timeline}
            inventory={attachments ? deliverableInventoryFromAttachments(attachments) : undefined}
            tasks={guest ? undefined : tasks}
            actorName={getActorName}
            onComment={(commentId) => push(`${page}#comment-${commentId}`)}
            onRun={() => push(page)}
          />
        ) : null
      }
    >
      <div className="rounded-card border bg-card p-1">
        <ul>
          {(all ? events : events.slice(0, SHOWN)).map((entry) => (
            <li key={entry.id} className={row}>
              <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{getActorName(entry.actor_type, entry.actor_id)}</span>{" "}
                {formatActivity(entry, issues, locale, getActorName, statusName)}
              </span>
              <time dateTime={entry.created_at} className="shrink-0 text-caption text-muted-foreground">
                {timeAgo(entry.created_at)}
              </time>
            </li>
          ))}
        </ul>
        {onOpenChat ? (
          <button type="button" onClick={onOpenChat} className={`${row} w-full rounded-md outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring`}>
            {chat}
          </button>
        ) : (
          <AppLink href={page} className={`${row} rounded-md outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring`}>
            {chat}
          </AppLink>
        )}
        {events.length > SHOWN && (
          <Button variant="ghost" size="xs" className="w-full text-muted-foreground" onClick={() => setAll(!all)}>
            {all ? t(($) => $.task_sheet.show_less) : t(($) => $.task_sheet.show_all, { count: events.length })}
          </Button>
        )}
      </div>
    </SheetSection>
  );
}
