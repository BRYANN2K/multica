"use client";

import { useQuery } from "@tanstack/react-query";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowLeft, GitPullRequest } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";
import { usePlanHost } from "../../../projects/components/plan/plan-host";

export function TaskBackButton() {
  const { t } = useT("tasks");
  const { back } = useNavigation();
  return (
    <IconButton label={t(($) => $.task.back)} tooltipSide="bottom" className="text-muted-foreground" onClick={back}>
      <ArrowLeft />
    </IconButton>
  );
}

/** The card's open pull request, one press from its review. */
export function TaskPullChip({ issueId }: { issueId: string }) {
  const { openReview } = usePlanHost();
  const { data } = useQuery(issuePullRequestsOptions(issueId));
  const open = data?.pull_requests.filter((p) => p.state === "open" || p.state === "draft") ?? [];
  const pull = open[0];
  if (!pull) return null;
  const content = (
    <>
      <GitPullRequest className={cn(pull.checks_failed ? "text-destructive" : "text-success")} />
      <span className="tabular-nums">#{pull.number}</span>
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
