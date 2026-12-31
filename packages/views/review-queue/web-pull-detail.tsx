"use client";

// One pull request where the app holds no code of its own: its state, its
// checks, its changes as the server reads them, and the way to answer.

import { lazy, Suspense, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@multica/core/api";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { ChevronLeft, ExternalLink, FileCode, TriangleAlert } from "@multica/ui/icons";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@multica/ui/components/ui/dialog";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { AppLink } from "../navigation";
import { AskChange } from "./ask-change";
import { checkState, hasConflicts, type QueueEntry } from "./queue-model";
import { useEntryFacts } from "./queue-list";

const PullRequestDiff = lazy(() => import("../issues/components/pull-request-diff"));

export function WebPullDetail({
  issueId,
  entry,
  pullKey,
  onVerdict,
  onBack,
}: {
  issueId: string;
  /** Null once it left the queue. */
  entry: QueueEntry | null;
  pullKey: string | null;
  onVerdict: () => void;
  onBack: () => void;
}) {
  const { t } = useT("review");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const issue = useQuery(issueDetailOptions(wsId, issueId));
  const list = useQuery(issuePullRequestsOptions(issueId));
  const pulls = list.data?.pull_requests ?? [];
  const pr =
    pulls.find((one) => `${one.repo_owner}/${one.repo_name}#${one.number}` === pullKey) ??
    (entry ? pulls.find((one) => one.id === entry.summary.id) : undefined) ??
    pulls[0];
  const facts = useEntryFacts({ pr: pr ?? null, working: entry?.working ?? false, summary: entry?.summary ?? (pr as never) });

  const back = (
    <Button size="sm" variant="ghost" className="md:hidden" onClick={onBack}>
      <ChevronLeft />
      {t(($) => $.detail.back)}
    </Button>
  );
  if (issue.error instanceof ApiError && issue.error.status === 404) {
    return <Note title={t(($) => $.detail.deleted)}>{back}</Note>;
  }
  if (issue.isError || list.isError) {
    return (
      <Note title={t(($) => $.detail.load_failed)}>
        <Button size="sm" variant="outline" onClick={() => void Promise.all([issue.refetch(), list.refetch()])}>
          {t(($) => $.queue.retry)}
        </Button>
        {back}
      </Note>
    );
  }
  if (!issue.data || list.isPending) {
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-6">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (!pr) return <Note title={t(($) => $.detail.gone)}>{back}</Note>;

  const checks = checkState(pr);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-6">
          <div className="flex md:hidden">{back}</div>
          <header>
            <AppLink
              href={paths.issueDetail(issueRouteRef(issue.data))}
              className="rounded-sm text-caption text-muted-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {issue.data.identifier} {issue.data.title}
            </AppLink>
            <h1 className="mt-1 text-title-sm font-medium break-words">{pr.title}</h1>
            <p className="mt-1 text-caption text-muted-foreground tabular-nums">
              {`${pr.repo_owner}/${pr.repo_name}#${pr.number}`}
              {facts.map((fact) => (
                <span key={fact.text} className={fact.className}>
                  {" · "}
                  {fact.text}
                </span>
              ))}
            </p>
          </header>
          {hasConflicts(pr) ? (
            <p className="flex items-start gap-1.5 text-label text-warning">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              {t(($) => $.detail.conflicts)}
            </p>
          ) : null}
          {checks.state === "failed" && pr.failed_check_names?.length ? (
            <section>
              <h2 className="text-label font-medium">{t(($) => $.detail.failed_checks)}</h2>
              <ul className="mt-1 text-label text-destructive">
                {pr.failed_check_names.map((name) => (
                  <li key={name} className="break-words">
                    {name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {pr.provider === undefined || pr.provider === "github" ? (
              pr.diff_head_sha ? (
                <Dialog>
                  <DialogTrigger render={<Button size="sm" variant="outline" />}>
                    <FileCode />
                    {t(($) => $.detail.read_diff)}
                  </DialogTrigger>
                  <DialogContent className="flex h-full flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(90rem,calc(100%-2rem))]">
                    <Suspense fallback={<Spinner className="m-auto" />}>
                      <PullRequestDiff key={pr.diff_head_sha} issueId={issueId} pr={pr} headSha={pr.diff_head_sha} verdict={null} />
                    </Suspense>
                  </DialogContent>
                </Dialog>
              ) : null
            ) : null}
            <a href={pr.html_url} target="_blank" rel="noreferrer noopener" className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}>
              {t(($) => $.detail.open_on_host)}
              <ExternalLink />
            </a>
          </div>
        </div>
      </div>
      <footer className="flex min-h-14 shrink-0 flex-wrap items-center justify-end gap-3 border-t px-4 py-2">
        <span className="mr-auto text-label text-muted-foreground">{t(($) => $.detail.merge_on_host)}</span>
        <AskChange
          issueId={issueId}
          identifier={issue.data.identifier}
          defaultAgentId={entry?.author?.type === "agent" ? entry.author.id : null}
          onSent={onVerdict}
        >
          {t(($) => $.detail.ask)}
        </AskChange>
      </footer>
    </div>
  );
}

function Note({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-label font-medium">{title}</p>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}
