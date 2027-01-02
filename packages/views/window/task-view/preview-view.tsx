"use client";

/** Trying the task: its environment, what to try in it, and the verdict. */

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueEnvironmentsOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import type { IssueEnvironment, TimelineEntry } from "@multica/core/types";
import { ArrowLeft, ArrowRight, Box, Check, CircleAlert, Clock, ExternalLink, Globe, Info, RotateCw, ShieldCheck, type IconComponent } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useLocale, useT } from "../../i18n";
import { useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { useIssueCases } from "../../issues/components/criteria/cases";
import { environmentTitle } from "../../issues/components/environment-model";
import { IssueEnvironmentsSection } from "../../issues/components/issue-environments-section";
import { useIssueCode, type HostPageHandle } from "../../platform";
import { FactorySelect } from "../../factory/select";
import { BrokenBoxes } from "./case-boxes";
import { hasPage, previewState, type PreviewState } from "./preview-state";
import { PreviewVerdict } from "./step-decision";
import { ViewBox, ViewEmpty, ViewFailed, ViewLine, ViewLoading } from "./shell";
import type { TaskViewProps } from "./types";

const NO_TIMELINE: TimelineEntry[] = [];

export function PreviewView({ issue, stepKey = issue.status, readOnly, actionsElsewhere, onOpenSheet }: TaskViewProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const query = useQuery(issueEnvironmentsOptions(wsId, issue.id));
  const [chosen, setChosen] = useState<string | null>(null);
  // Once something was tried on this step, what came of it replaces what to try.
  const found = useIssueCases(issue, stepKey);
  const tried = found.cases.length + found.annoyances.length > 0;

  if (query.isPending) return <ViewLoading />;
  if (query.isError) return <ViewFailed onRetry={() => void query.refetch()} />;
  const state = previewState(query.data);
  const ranked = state.kind === "live" ? state.live : [];
  const env = ranked.find((e) => e.id === chosen) ?? ranked[0];
  const canStart = !readOnly && (query.data.configs ?? []).some((config) => config.environments.length > 0);

  return (
    // An element cannot answer its own container query: the width is asked of this one.
    <div className="@container/preview flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @xl/preview:flex-row @xl/preview:overflow-hidden">
        {env ? <Page env={env} /> : <NoPage issue={issue} state={state} canStart={canStart} readOnly={readOnly} />}
        <aside className="flex shrink-0 flex-col gap-3 border-t p-3 @xl/preview:w-56 @xl/preview:overflow-y-auto @xl/preview:border-t-0 @xl/preview:border-l @4xl/preview:w-68">
          {ranked.length > 1 && (
            <FactorySelect
              className="w-full"
              label={t(($) => $.view.preview.which)}
              value={env!.id}
              onChange={setChosen}
              options={ranked.map((e) => ({ value: e.id, label: environmentTitle(e) }))}
            />
          )}
          {tried ? <BrokenBoxes found={found} /> : <WhatToTry issue={issue} onOpenSheet={onOpenSheet} />}
          {!readOnly && !actionsElsewhere && <PreviewVerdict key={issue.id} issue={issue} />}
          {env && !tried && <ThisEnvironment env={env} />}
          {env && !readOnly && (
            // Stopping, restarting and logs stay where the task page has them.
            <div className="-mx-2">
              <IssueEnvironmentsSection issueId={issue.id} assigneeType={issue.assignee_type} assigneeId={issue.assignee_id} />
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Nothing runs: which of the reasons it is, and what starts it again. */
function NoPage({
  issue,
  state,
  canStart,
  readOnly,
}: {
  issue: TaskViewProps["issue"];
  state: PreviewState;
  canStart: boolean;
  readOnly: boolean;
}) {
  const { t } = useT("factory");
  const { t: delivery } = useT("delivery");
  const [starting, setStarting] = useState(false);
  const said: Record<Exclude<PreviewState["kind"], "live">, { icon: IconComponent; title: string; hint?: string }> = {
    none: { icon: Box, title: t(($) => $.view.preview.none), hint: t(($) => $.view.preview.none_hint) },
    starting: { icon: Box, title: t(($) => $.view.preview.starting) },
    failed: { icon: CircleAlert, title: delivery(($) => $.preview.failed) },
    unanswered: { icon: CircleAlert, title: delivery(($) => $.preview.unanswered) },
    expired: { icon: Clock, title: delivery(($) => $.preview.expired) },
    stopped: { icon: Box, title: delivery(($) => $.preview.stopped) },
  };
  if (state.kind === "live") return null;
  if (state.kind === "starting") {
    return (
      <div role="status" data-preview="starting" className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
        <Spinner className="size-5 text-muted-foreground" />
        <p className="text-body font-medium">{said.starting.title}</p>
      </div>
    );
  }
  const { icon, title, hint } = said[state.kind];
  const why = state.kind === "failed" ? state.excerpt || state.error : "";
  return (
    <div data-preview={state.kind} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div role={state.kind === "failed" ? "alert" : "status"} className="flex flex-1 flex-col">
        <ViewEmpty
          icon={icon}
          title={title}
          hint={hint}
          action={
            <>
              {why && (
                <pre className="max-h-32 w-full max-w-md overflow-auto rounded-sm bg-destructive/10 px-2 py-1 text-left font-mono text-micro leading-4 whitespace-pre-wrap text-destructive">
                  {why}
                </pre>
              )}
              {canStart && !starting && (
                <Button variant="outline" size="xs" onClick={() => setStarting(true)}>
                  {state.kind === "none" ? t(($) => $.task_sheet.start_environment) : delivery(($) => $.preview.start_again)}
                </Button>
              )}
            </>
          }
        />
      </div>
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
    <div data-preview={env.state} className="flex min-h-80 min-w-0 flex-1 flex-col @xl/preview:min-h-0">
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

/** What its repository declares of it. Nothing declared, nothing said. */
function ThisEnvironment({ env }: { env: IssueEnvironment }) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const locale = useLocale();
  const live = env.state === "running" || env.state === "starting";
  const known = typeof env.alone === "boolean" || !!env.data || (live && !!env.expires_at);
  if (!known) return null;
  return (
    <ViewBox
      icon={ShieldCheck}
      title={env.alone ? t(($) => $.view.preview.sandbox) : t(($) => $.view.preview.environment)}
      aside={env.alone && env.state === "running" ? t(($) => $.view.preview.ready) : issues(($) => $.environments.state[env.state])}
      tone={env.state === "running" ? "success" : "warning"}
    >
      {typeof env.alone === "boolean" &&
        (env.alone ? (
          <ViewLine icon={Check} note={t(($) => $.view.preview.alone_note)}>{t(($) => $.view.preview.alone)}</ViewLine>
        ) : (
          <ViewLine icon={Info}>{t(($) => $.view.preview.shared)}</ViewLine>
        ))}
      {env.data && (
        <ViewLine icon={Check}>
          <span dir="auto">{env.data}</span>
        </ViewLine>
      )}
      {live && env.expires_at && (
        <ViewLine icon={Check}>
          {t(($) => $.view.preview.expires, {
            time: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(env.expires_at)),
          })}
        </ViewLine>
      )}
    </ViewBox>
  );
}
