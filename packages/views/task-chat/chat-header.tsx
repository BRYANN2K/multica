"use client";

import type { ReactNode } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths, issueRouteRef } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { ArrowUpRight, Search } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { useStatusLabel } from "../issues/utils/status-label";
import { AppLink } from "../navigation";
import { useT } from "../i18n";
import type { ChatStanding } from "./standing";

export function ChatHeader({
  issue,
  standing,
  onFind,
  actions,
  taskHref,
}: {
  issue: Issue;
  standing: ChatStanding;
  onFind: () => void;
  actions?: ReactNode;
  taskHref?: string;
}) {
  const { t } = useT("taskchat");
  const { getActorName } = useActorName();
  const paths = useWorkspacePaths();
  const step = useStatusLabel(useWorkspaceId())(issue.status);
  const { holder, target, state } = standing;
  // The one the box writes to; the person holding the step where there is none.
  const who = target ?? holder;
  // With no agent to speak of, the name would say that the reader waits for the reader.
  const alone = state === "yours" && !target;
  const doing = {
    held: t(($) => $.header.held),
    asking: t(($) => $.header.asking),
    // Named for the box where a person holds the step: that agent holds nothing.
    working: target?.mention ? t(($) => $.header.working) : t(($) => $.header.holds, { step }),
    queued: t(($) => $.header.queued),
    yours: alone ? t(($) => $.header.yours_alone) : t(($) => $.header.yours),
    theirs: t(($) => $.header.theirs, { name: holder ? getActorName(holder.type, holder.id) : "" }),
    resting: t(($) => $.header.resting),
  }[state];
  return (
    <header className="flex h-10 shrink-0 items-center gap-2 border-b pr-2 pl-4">
      {who && <ActorAvatar actorType={who.type} actorId={who.id} size="sm" enableHoverCard showStatusDot={who.type === "agent"} />}
      <p className="flex min-w-0 flex-1 items-baseline gap-2" role="status">
        {who && !alone && <span className="max-w-1/2 shrink-0 truncate text-label font-semibold">{getActorName(who.type, who.id)}</span>}
        <span
          data-state={state}
          className={cn("min-w-0 truncate text-label text-muted-foreground", (state === "asking" || state === "yours" || state === "held") && "text-warning")}
        >
          {who ? doing : t(($) => $.header.nobody)}
        </span>
      </p>
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t(($) => $.header.search)} onClick={onFind}>
        <Search />
      </Button>
      <AppLink
        href={taskHref ?? paths.issueDetail(issueRouteRef(issue))}
        aria-label={t(($) => $.header.open_task)}
        title={t(($) => $.header.open_task)}
        className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "text-muted-foreground" })}
      >
        <ArrowUpRight />
      </AppLink>
      {actions}
    </header>
  );
}
