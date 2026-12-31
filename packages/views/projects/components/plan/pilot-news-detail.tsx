"use client";

// One notification read in Pilot: what it says, the task, and what the
// Notifications page does with a row. The page itself is one click away.

import { useState } from "react";
import { useArchiveInbox, useMarkInboxRead } from "@multica/core/inbox/mutations";
import { useWorkspacePaths } from "@multica/core/paths";
import type { InboxItem } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Archive, ArrowUpRight, Check, Clock } from "@multica/ui/icons";
import { useT, useTimeAgo } from "../../../i18n";
import { InboxActorLine } from "../../../inbox/components/inbox-actor";
import { getInboxDisplayTitle, inboxRowHref } from "../../../inbox/components/inbox-display";
import { InboxSnoozeMenu } from "../../../inbox/components/inbox-snooze-menu";
import { useInboxSnooze } from "../../../inbox/components/use-inbox-snooze";
import { AppLink } from "../../../navigation";

export function PilotNewsDetail({ item, onOpen }: { item: InboxItem; onOpen: () => void }) {
  const { t } = useT("pilot");
  const timeAgo = useTimeAgo();
  const paths = useWorkspacePaths();
  const markRead = useMarkInboxRead();
  const archive = useArchiveInbox();
  const { snooze } = useInboxSnooze();
  const [snoozing, setSnoozing] = useState(false);
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-6">
      <div>
        <p className="text-caption text-muted-foreground">{t(($) => $.detail.came_ago, { ago: timeAgo(item.created_at) })}</p>
        <h2 className="mt-1 text-title font-semibold text-balance break-words">{getInboxDisplayTitle(item)}</h2>
        <p className="mt-1 text-body text-muted-foreground">
          {/* The text below says what happened; above it, only who wrote it. */}
          <InboxActorLine item={item} detail={item.body ? "" : undefined} />
          {item.issue_identifier ? <span className="ml-2 tabular-nums">{item.issue_identifier}</span> : null}
        </p>
      </div>
      {item.body && <p className="max-h-96 overflow-y-auto text-body leading-relaxed break-words whitespace-pre-wrap">{item.body}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {item.issue_id && (
          <Button size="sm" onClick={onOpen}>
            <ArrowUpRight />
            {t(($) => $.detail.open)}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => markRead.mutate(item.id)}>
          <Check />
          {t(($) => $.news.read)}
        </Button>
        <Button size="sm" variant="outline" onClick={() => archive.mutate(item.id)}>
          <Archive />
          {t(($) => $.news.archive)}
        </Button>
        <InboxSnoozeMenu
          open={snoozing}
          onOpenChange={setSnoozing}
          onSnooze={(until) => snooze(item, until)}
          align="start"
          trigger={
            <Button size="sm" variant="ghost">
              <Clock />
              {t(($) => $.news.snooze)}
            </Button>
          }
        />
      </div>
      <AppLink
        href={inboxRowHref(paths, item)}
        className="self-start rounded-sm text-caption text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t(($) => $.news.details)}
      </AppLink>
    </article>
  );
}
