"use client";

import { useQuery } from "@tanstack/react-query";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueEnvironmentsOptions } from "@multica/core/issues/queries";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowLeft, GitPullRequest, Globe, Server } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";
import { usePlanHost } from "../../../projects/components/plan/plan-host";
import { useWindowHost } from "../../../window/window-host";
import { environmentTitle } from "../environment-model";

export function TaskBackButton() {
  const { t } = useT("tasks");
  const { back } = useNavigation();
  return (
    <IconButton label={t(($) => $.task.back)} tooltipSide="bottom" className="text-muted-foreground" onClick={back}>
      <ArrowLeft />
    </IconButton>
  );
}

/**
 * What runs for this task right now, one press from each: a page opens beside
 * the task, anything else brings its line of the environments into view.
 */
export function TaskPlaces({ issueId, onShow }: { issueId: string; onShow: () => void }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const host = useWindowHost();
  const { data } = useQuery(issueEnvironmentsOptions(wsId, issueId));
  const running = (data?.environments ?? []).filter((env) => env.ended_at === null && env.state === "running");
  if (running.length === 0) return null;
  return (
    <ul aria-label={t(($) => $.task.running_places)} data-slot="task-places" className="flex min-w-0 items-center gap-0.5 overflow-hidden">
      {running.map((env) => {
        const page = /^https?:\/\//i.test(env.url);
        const Icon = page ? Globe : Server;
        const name = environmentTitle(env);
        return (
          <li key={env.id} className="flex min-w-0">
            <Button
              variant="ghost"
              size="sm"
              className="min-w-0 max-w-40 text-muted-foreground"
              aria-label={name}
              title={page ? env.url : name}
              onClick={() => (page && host ? host.open({ kind: "link", url: env.url }, { beside: true }) : onShow())}
            >
              <Icon aria-hidden />
              {/* A narrow header keeps the picture and the light; the name is the tooltip. */}
              <span className="hidden truncate @[56rem]/issue-header:inline">{name}</span>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/** The card's open pull request, one press from its review. */
export function TaskPullChip({ issueId }: { issueId: string }) {
  const { t } = useT("tasks");
  const { openReview } = usePlanHost();
  const { data } = useQuery(issuePullRequestsOptions(issueId));
  const open = data?.pull_requests.filter((p) => p.state === "open" || p.state === "draft") ?? [];
  const pull = open[0];
  if (!pull) return null;
  const content = (
    <>
      <GitPullRequest className={cn(pull.checks_failed ? "text-destructive" : "text-success")} />
      <span className="tabular-nums">{openReview ? t(($) => $.task.review, { number: pull.number }) : `#${pull.number}`}</span>
      {open.length > 1 && <span className="text-muted-foreground">+{open.length - 1}</span>}
    </>
  );
  return openReview ? (
    <Button variant="outline" size="sm" onClick={() => openReview(issueId)}>
      {content}
    </Button>
  ) : (
    <Button variant="outline" size="sm" nativeButton={false} render={<a href={pull.html_url} target="_blank" rel="noreferrer" />}>
      {content}
    </Button>
  );
}
