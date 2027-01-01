"use client";

/** A running environment of the task, with what to try in it. */

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueEnvironmentsOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import type { IssueEnvironment, TimelineEntry } from "@multica/core/types";
import { ArrowLeft, ArrowRight, Box, Check, ExternalLink, Globe, Info, RotateCw, ShieldCheck } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useLocale, useT, useTimeAgo } from "../../i18n";
import { useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { environmentTitle, isLive } from "../../issues/components/environment-model";
import { IssueEnvironmentsSection } from "../../issues/components/issue-environments-section";
import { useIssueCode, type HostPageHandle } from "../../platform";
import { FactorySelect } from "../../factory/select";
import { ViewBox, ViewEmpty, ViewFailed, ViewLine, ViewLoading } from "./shell";
import type { TaskViewProps } from "./types";

const NO_TIMELINE: TimelineEntry[] = [];

/** A page a person can open: what is live and answers on a web address. */
const hasPage = (env: IssueEnvironment) => env.kind !== "app" && /^https?:\/\//i.test(env.url);

export function PreviewView({ issue, readOnly, onOpenSheet }: TaskViewProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const query = useQuery(issueEnvironmentsOptions(wsId, issue.id));
  const [chosen, setChosen] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  if (query.isPending) return <ViewLoading />;
  if (query.isError) return <ViewFailed onRetry={() => void query.refetch()} />;
  const live = query.data.environments.filter(isLive);
  // A running one with a page first, the newest of them.
  const ranked = [...live].sort(
    (a, b) =>
      Number(b.state === "running" && hasPage(b)) - Number(a.state === "running" && hasPage(a)) ||
      Number(hasPage(b)) - Number(hasPage(a)) ||
      b.started_at.localeCompare(a.started_at),
  );
  const env = ranked.find((e) => e.id === chosen) ?? ranked[0];

  if (!env) {
    const canStart = !readOnly && (query.data.configs ?? []).some((config) => config.environments.length > 0);
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <ViewEmpty
          icon={Box}
          title={t(($) => $.view.preview.none)}
          hint={t(($) => $.view.preview.none_hint)}
          action={
            canStart && !starting ? (
              <Button variant="outline" size="xs" onClick={() => setStarting(true)}>
                {t(($) => $.task_sheet.start_environment)}
              </Button>
            ) : undefined
          }
        />
        {!readOnly && (
          // The task page's section: it starts what the repository declares,
          // and keeps the environments that ended with their logs.
          <div className="mx-auto w-full max-w-md px-4 pb-6 empty:hidden">
            <IssueEnvironmentsSection
              issueId={issue.id}
              assigneeType={issue.assignee_type}
              assigneeId={issue.assignee_id}
              reveal={starting}
              onRevealEnd={() => setStarting(false)}
            />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="@container/preview flex min-h-0 flex-1">
      <Page env={env} />
      <aside className="flex w-52 shrink-0 flex-col gap-3 overflow-y-auto border-l p-3 @max-xl/preview:hidden @4xl/preview:w-68">
        {ranked.length > 1 && (
          <FactorySelect
            className="w-full"
            label={t(($) => $.view.preview.which)}
            value={env.id}
            onChange={setChosen}
            options={ranked.map((e) => ({ value: e.id, label: environmentTitle(e) }))}
          />
        )}
        <WhatToTry issue={issue} onOpenSheet={onOpenSheet} />
        <ThisEnvironment env={env} />
        {!readOnly && (
          // Stopping, restarting and logs stay where the task page has them.
          <div className="-mx-2">
            <IssueEnvironmentsSection issueId={issue.id} assigneeType={issue.assignee_type} assigneeId={issue.assignee_id} />
          </div>
        )}
      </aside>
    </div>
  );
}

function Page({ env }: { env: IssueEnvironment }) {
  const { t } = useT("factory");
  const { Page: HostPage } = useIssueCode();
  const page = useRef<HostPageHandle>(null);
  const shown = env.state === "running" && hasPage(env);
  const address = [environmentTitle(env), hasPage(env) ? env.url : ""].filter(Boolean).join(" · ");
  const open = hasPage(env) && (
    <a className={buttonVariants({ variant: "outline", size: "xs" })} href={env.url} target="_blank" rel="noreferrer noopener">
      {t(($) => $.view.preview.open)}
      <ExternalLink />
    </a>
  );
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        {HostPage && (
          <>
            <IconButton size="icon-xs" label={t(($) => $.view.preview.back)} disabled={!shown} onClick={() => page.current?.back()}>
              <ArrowLeft />
            </IconButton>
            <IconButton size="icon-xs" label={t(($) => $.view.preview.reload)} disabled={!shown} onClick={() => page.current?.reload()}>
              <RotateCw />
            </IconButton>
          </>
        )}
        <span dir="ltr" title={address} className="min-w-0 flex-1 truncate rounded-md bg-muted px-2.5 py-1 text-caption font-medium">
          {address}
        </span>
        {hasPage(env) && (
          <IconButton size="icon-xs" label={t(($) => $.view.preview.open)} nativeButton={false} render={<a href={env.url} target="_blank" rel="noreferrer noopener" />}>
            <ExternalLink />
          </IconButton>
        )}
      </div>
      <div className="relative min-h-0 flex-1 bg-muted/30">
        {shown && HostPage ? (
          <HostPage ref={page} url={env.url} />
        ) : (
          <div role="status" className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            {env.state === "starting" ? <Spinner className="size-5 text-muted-foreground" /> : <Globe aria-hidden className="size-6 text-faint-foreground" />}
            <p className="text-label text-muted-foreground">
              {env.state === "starting"
                ? t(($) => $.view.preview.starting)
                : env.state !== "running"
                  ? t(($) => $.view.preview.unreachable)
                  : hasPage(env)
                    ? t(($) => $.view.preview.outside)
                    : t(($) => $.view.preview.no_page)}
            </p>
            {env.state === "running" && open}
          </div>
        )}
      </div>
    </div>
  );
}

/** The criteria of the request, and how each was reproduced when its proof says so. */
function WhatToTry({ issue, onOpenSheet }: { issue: TaskViewProps["issue"]; onOpenSheet: () => void }) {
  const { t } = useT("factory");
  const { data: timeline = NO_TIMELINE } = useQuery(issueTimelineOptions(issue.id));
  const { rows } = useCardCriteria(issue, timeline);
  return (
    <ViewBox icon={Box} title={t(($) => $.view.preview.try)} aside={rows.length || undefined}>
      {rows.length === 0 ? (
        <>
          <p className="text-label text-muted-foreground">{t(($) => $.view.preview.try_none)}</p>
          <button type="button" onClick={onOpenSheet} className="self-start rounded-xs text-caption underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t(($) => $.view.open_sheet)}
          </button>
        </>
      ) : (
        rows.map((row) => (
          <ViewLine key={row.id} icon={row.verdict?.value === "held" ? Check : ArrowRight} note={row.proof?.redo || undefined}>
            {row.text ?? row.id}
          </ViewLine>
        ))
      )}
    </ViewBox>
  );
}

function ThisEnvironment({ env }: { env: IssueEnvironment }) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const timeAgo = useTimeAgo();
  const locale = useLocale();
  const wsId = useWorkspaceId();
  const { data: runtimes } = useQuery(runtimeListOptions(wsId));
  const machine = runtimes?.find((r) => r.id === env.runtime_id)?.name;
  return (
    <ViewBox
      icon={ShieldCheck}
      title={t(($) => $.view.preview.environment)}
      aside={issues(($) => $.environments.state[env.state])}
      tone={env.state === "running" ? "success" : "warning"}
    >
      <ViewLine icon={Info}>{env.source === "config" ? t(($) => $.view.preview.declared) : t(($) => $.view.preview.detected)}</ViewLine>
      <ViewLine icon={Info}>{issues(($) => $.environments.started_ago, { time: timeAgo(env.started_at) })}</ViewLine>
      {env.expires_at && (
        <ViewLine icon={Info}>
          {t(($) => $.view.preview.expires, {
            time: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(env.expires_at)),
          })}
        </ViewLine>
      )}
      {machine && <ViewLine icon={Info}>{t(($) => $.view.preview.machine, { machine })}</ViewLine>}
    </ViewBox>
  );
}
