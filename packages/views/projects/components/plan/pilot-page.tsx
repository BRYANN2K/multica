"use client";

// Pilot: what waits for the person on the left, the one thing being read on the
// right. The whole plan and what was done are one tab away.

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspacePresenceMap } from "@multica/core/agents";
import { useWorkspaceId } from "@multica/core/hooks";
import { inboxItemTarget } from "@multica/core/inbox/group";
import { useArchiveAllReadInbox, useMarkAllInboxRead } from "@multica/core/inbox/mutations";
import { inboxListOptions } from "@multica/core/inbox/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { usePilotPlaceStore } from "@multica/core/projects/plan-place-store";
import type { InboxItem, Project } from "@multica/core/types";
import { useWindowStore } from "@multica/core/window";
import { Button } from "@multica/ui/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { GitBranch, Settings } from "@multica/ui/icons";
import { useHostSettings } from "../../../extensions/host-settings";
import { SegmentedToggle } from "../../../common/segmented-toggle";
import { useT } from "../../../i18n";
import { inboxItemIssueHref, inboxRowHref } from "../../../inbox/components/inbox-display";
import { inboxTabHref } from "../../../inbox/components/inbox-view";
import { IssuePeekHost } from "../../../issues/components/issue-peek";
import { useIssuePeekActions } from "../../../issues/surface/peek-context";
import { AppLink, useNavigation } from "../../../navigation";
import { useMainAgent, useProjectPlace } from "../../../window/use-main-agent";
import { useWindowHost } from "../../../window/window-host";
import { useOpenCard } from "./for-you";
import { useOpenDiscussion } from "./pilot-chat";
import { PilotDetail } from "./pilot-detail";
import { DoneLog } from "./pilot-done";
import { cursorRow, isRead, pickRows, pilotRows, type PickRow } from "./pilot-groups";
import { PilotList, type NewsActions } from "./pilot-list";
import { decisionProject, type Decision } from "./pilot-model";
import { newsRows } from "./pilot-news";
import { PilotNewsDetail } from "./pilot-news-detail";
import { PilotRidges } from "./pilot-ridges";
import { useListText } from "./plan-text";
import { PlanView } from "./plan-view";
import { useDecisions, type Decisions } from "./use-decisions";

export type PilotTab = "todo" | "all" | "done";
export type InboxKindFilter = "all" | "prs" | "decisions" | "failed";

const ALL = "all";
const NO_INBOX: InboxItem[] = [];
const NO_FOLDS: Record<string, boolean> = {};

function inboxBucketOf(decision: Decision): Exclude<InboxKindFilter, "all"> {
  if (decision.kind === "review" || decision.kind === "checks") return "prs";
  if (decision.kind === "failed" || decision.kind === "quota" || decision.kind === "held") return "failed";
  return "decisions";
}

export function PilotPage() {
  const { searchParams } = useNavigation();
  const asked = searchParams.get("plan");
  const tab: PilotTab = asked === "all" || asked === "done" ? asked : "todo";
  // In the Studio frame a task is read in its studio, never in a side preview.
  const Host = useWindowStore((s) => s.frame === "studio") ? Fragment : IssuePeekHost;
  const wsId = useWorkspaceId();
  const decisions = useDecisions(wsId);
  const stored = usePilotPlaceStore((s) => s.places[wsId]?.project);
  const keep = usePilotPlaceStore((s) => s.keep);
  const { list, plan, loading } = decisions;
  const [kindFilter, setKindFilter] = useState<InboxKindFilter>("all");
  // A project that is gone filters nothing.
  const project = plan.projects.some((p) => p.id === stored) ? stored! : null;
  const byProject = useMemo(() => (project ? list.filter((d) => decisionProject(d) === project) : list), [list, project]);
  const bucketCounts = useMemo(() => {
    const counts = { prs: 0, decisions: 0, failed: 0 };
    for (const d of byProject) counts[inboxBucketOf(d)] += 1;
    return counts;
  }, [byProject]);
  const activeBuckets = (bucketCounts.prs > 0 ? 1 : 0) + (bucketCounts.decisions > 0 ? 1 : 0) + (bucketCounts.failed > 0 ? 1 : 0);
  const effectiveKind: InboxKindFilter =
    kindFilter === "all" || bucketCounts[kindFilter] > 0 ? kindFilter : "all";
  const shown = useMemo(
    () => (effectiveKind === "all" ? byProject : byProject.filter((d) => inboxBucketOf(d) === effectiveKind)),
    [byProject, effectiveKind],
  );
  // Worth a filter only when what waits comes from more than one place.
  const waitingIn = new Set(list.map(decisionProject));
  const choices = plan.projects.filter((p) => p.id === project || waitingIn.has(p.id));

  return (
    <div className="@container/pilot flex min-h-0 flex-1 flex-col">
      {/* The plan counts its own cards, which is not the number of decisions: one count a page. */}
      <PilotHeader tab={tab} count={loading || plan.failed || tab === "all" ? null : list.length}>
        {tab === "todo" && !loading && (
          <div className="flex flex-wrap items-center gap-2">
            {(project || waitingIn.size > 1) && choices.length > 0 && (
              <ProjectFilter projects={choices} value={project} onChange={(next) => keep(wsId, { project: next })} />
            )}
            {activeBuckets > 1 && (
              <KindFilter value={effectiveKind} counts={bucketCounts} onChange={setKindFilter} />
            )}
          </div>
        )}
      </PilotHeader>
      <Host>
        {tab === "all" ? (
          <PlanView />
        ) : tab === "done" ? (
          <Done wsId={wsId} decisions={decisions} />
        ) : (
          <ToDecide wsId={wsId} decisions={decisions} shown={shown} project={plan.projects.find((p) => p.id === project)} />
        )}
      </Host>
    </div>
  );
}

function KindFilter({
  value,
  counts,
  onChange,
}: {
  value: InboxKindFilter;
  counts: { prs: number; decisions: number; failed: number };
  onChange: (next: InboxKindFilter) => void;
}) {
  const { t } = useT("pilot");
  const options: [InboxKindFilter, string][] = [["all", t(($) => $.filter.kind.all)]];
  if (counts.prs > 0) options.push(["prs", `${t(($) => $.filter.kind.prs)} · ${counts.prs}`]);
  if (counts.decisions > 0) options.push(["decisions", `${t(($) => $.filter.kind.decisions)} · ${counts.decisions}`]);
  if (counts.failed > 0) options.push(["failed", `${t(($) => $.filter.kind.failed)} · ${counts.failed}`]);
  return <SegmentedToggle<InboxKindFilter> value={value} onChange={onChange} options={options} />;
}

function PilotHeader({ tab, count, children }: { tab: PilotTab; count: number | null; children: ReactNode }) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const paths = useWorkspacePaths();
  const { replace } = useNavigation();
  const windowHost = useWindowHost();
  // Only the desktop app watches tasks, so only it has something to set.
  const hasSettings = useHostSettings().some((page) => page.value === "plan");
  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1.5">
      <h1 className="truncate text-label font-medium">{t(($) => $.heading)}</h1>
      <span aria-live="polite" className="shrink-0 text-caption text-muted-foreground tabular-nums">
        {count === null ? null : t(($) => $.count, { count })}
      </span>
      <div className="mr-auto min-w-0">{children}</div>
      {windowHost && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1.5 text-muted-foreground hover:text-foreground"
          onClick={() => windowHost.open({ kind: "changes" }, { beside: true })}
        >
          <GitBranch aria-hidden className="size-3.5" />
          <span>{t(($) => $.local_changes)}</span>
        </Button>
      )}
      <SegmentedToggle<PilotTab>
        value={tab}
        onChange={(next) => replace(next === "todo" ? paths.inbox() : `${paths.inbox()}?plan=${next}`)}
        options={[
          ["todo", t(($) => $.tabs.todo)],
          ["all", t(($) => $.tabs.plan)],
          ["done", t(($) => $.tabs.done)],
        ]}
      />
      {hasSettings && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={tPlan(($) => $.settings.open)}
          title={tPlan(($) => $.settings.open)}
          render={<AppLink href={`${paths.settings()}?tab=plan`} />}
          nativeButton={false}
        >
          <Settings />
        </Button>
      )}
    </header>
  );
}

function ProjectFilter({ projects, value, onChange }: { projects: readonly Project[]; value: string | null; onChange: (project: string | null) => void }) {
  const { t } = useT("pilot");
  return (
    <Select
      items={[{ value: ALL, label: t(($) => $.filter.all) }, ...projects.map((p) => ({ value: p.id, label: p.title }))]}
      value={value ?? ALL}
      onValueChange={(next) => next && onChange(next === ALL ? null : next)}
    >
      <SelectTrigger size="sm" aria-label={t(($) => $.filter.label)} className="max-w-52">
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
  );
}

function ToDecide({
  wsId,
  decisions,
  shown,
  project,
}: {
  wsId: string;
  decisions: Decisions;
  /** The decisions of the project filtered on, or all of them. */
  shown: readonly Decision[];
  project: Project | undefined;
}) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const { t: tInbox } = useT("inbox");
  const listText = useListText();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { list, notes, markDone, plan, loading } = decisions;

  const inbox = useQuery(inboxListOptions(wsId));
  const items = inbox.data ?? NO_INBOX;
  const news = useMemo(() => newsRows(items, list, plan.now), [items, list, plan.now]);

  const titles = useMemo(() => new Map(plan.projects.map((p) => [p.id, p.title])), [plan.projects]);
  const projectTitleOf = (decision: Decision) => {
    const id = decisionProject(decision);
    return id ? titles.get(id) : undefined;
  };

  const place = usePilotPlaceStore((s) => s.places[wsId]);
  const keep = usePilotPlaceStore((s) => s.keep);
  const folds = place?.open ?? NO_FOLDS;
  const { workflowOf } = plan;
  const rows = useMemo(
    () =>
      pilotRows({
        decisions: shown,
        news,
        open: folds,
        stepRank: ({ card }) => {
          const at = card ? (workflowOf(card.issue)?.steps.findIndex((s) => s.status_key === card.issue.status) ?? -1) : -1;
          return at < 0 ? Number.MAX_SAFE_INTEGER : at;
        },
      }),
    [shown, news, folds, workflowOf],
  );
  const picks = useMemo(() => pickRows(rows), [rows]);

  // What was read stays read; once it is settled, what took its place is.
  const selected = place?.selected;
  const at = useRef(0);
  const cursor = loading ? undefined : cursorRow(picks, selected, at.current);
  const index = cursor ? picks.indexOf(cursor) : 0;
  useEffect(() => {
    if (!cursor) return;
    at.current = index;
    if (cursor.key !== selected) keep(wsId, { selected: cursor.key });
  }, [cursor, index, selected, keep, wsId]);

  // On a group's own row the right side keeps what was last read.
  const lastRead = useRef<string | undefined>(undefined);
  const read = isRead(cursor) ? cursor : (picks.find((row) => row.key === lastRead.current && isRead(row)) ?? picks.find((row) => row.kind === "decision"));
  const reading = isRead(read) ? read : undefined;
  useEffect(() => {
    lastRead.current = reading?.key;
  }, [reading?.key]);

  const reader = useRef<HTMLDivElement>(null);
  useEffect(() => {
    reader.current?.scrollTo?.({ top: 0 });
  }, [reading?.key]);

  const openCard = useOpenCard();
  const openDiscussion = useOpenDiscussion();
  const peek = useIssuePeekActions();
  const openItem = (item: InboxItem) => {
    if (!item.issue_id) return push(inboxRowHref(paths, item));
    const target = inboxItemTarget(item);
    if (peek && !target.commentId && !target.appRequestId) return peek.open(item.issue_id);
    push(inboxItemIssueHref(paths, item, item.issue_id));
  };
  const toggle = (row: Extract<PickRow, { kind: "group" | "news" }>) =>
    keep(wsId, { selected: row.key, open: { ...folds, [row.key]: !row.open } });
  const select = (key: string) => {
    const row = picks.find((one) => one.key === key);
    if (row?.kind === "group" || row?.kind === "news") toggle(row);
    else keep(wsId, { selected: key });
  };
  const activate = (row: PickRow) => {
    if (row.kind === "group" || row.kind === "news") return toggle(row);
    if (row.kind === "item") return openItem(row.news.item);
    const { session, card, notice } = row.decision;
    keep(wsId, { selected: row.key });
    if (session) openDiscussion(session.id);
    else if (card) openCard(card.issue);
    else if (notice) push(inboxRowHref(paths, notice));
  };

  // J and K, or the arrows from the list, move without deciding. Enter opens.
  const focus = useRef(false);
  const keys = useRef({ picks, index, cursor, activate });
  keys.current = { picks, index, cursor, activate };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // Never steal J/K or Enter when the user is interacting with the right split pane.
      if (target?.closest("[data-beside-pane], [data-pane-bar]") || active?.closest("[data-beside-pane], [data-pane-bar]")) return;
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=radiogroup], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      const { picks, index, cursor, activate } = keys.current;
      const row = target?.closest<HTMLElement>("[data-row-key]");
      if (event.key === "Enter") {
        // Another button or a link keeps its own Enter.
        if (!row && target?.closest("button, a, [role=button], [role=tab], [role=combobox]")) return;
        const on = row ? picks.find((one) => one.key === row.dataset.rowKey) : cursor;
        if (!on) return;
        event.preventDefault();
        if (!event.repeat) activate(on);
        return;
      }
      const by = event.key === "j" || (row && event.key === "ArrowDown") ? 1 : event.key === "k" || (row && event.key === "ArrowUp") ? -1 : 0;
      const next = by ? picks[index + by] : undefined;
      if (!next) return;
      event.preventDefault();
      focus.current = !!row;
      keep(wsId, { selected: next.key });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keep, wsId]);

  const markAllRead = useMarkAllInboxRead();
  const archiveAllRead = useArchiveAllReadInbox();
  const newsActions: NewsActions = {
    readAll: () => markAllRead.mutate(undefined, { onError: () => toast.error(tInbox(($) => $.errors.mark_all_read_failed)) }),
    archiveRead: () => archiveAllRead.mutate(undefined, { onError: () => toast.error(tInbox(($) => $.errors.archive_all_read_failed)) }),
    openAll: () => push(inboxTabHref(paths, "inbox")),
  };

  if (plan.failed) {
    return (
      <div role="alert" className="flex items-center gap-3 px-6 py-6 text-body text-muted-foreground">
        {tPlan(($) => $.load_failed)}
        <Button size="sm" variant="outline" onClick={plan.retry}>
          {tPlan(($) => $.retry)}
        </Button>
      </div>
    );
  }
  if (loading) return <PilotSkeleton />;

  let detail: ReactNode;
  if (reading?.kind === "decision") {
    const { decision } = reading;
    detail = (
      <PilotDetail
        key={reading.key}
        decision={decision}
        plan={plan}
        note={decision.card ? notes.get(decision.card) : undefined}
        projectTitle={projectTitleOf(decision)}
        onDone={() => markDone(decision)}
      />
    );
  } else if (reading?.kind === "item") {
    detail = <PilotNewsDetail key={reading.key} item={reading.news.item} onOpen={() => openItem(reading.news.item)} />;
  } else if (list.length === 0) {
    detail = <Settled running={plan.cards.filter((card) => card.group === "running").length} />;
  } else if (project && shown.length === 0) {
    detail = (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-10 text-center">
        <p className="max-w-md text-body break-words text-muted-foreground">{t(($) => $.filter.none, { project: project.title })}</p>
        <Button size="sm" variant="outline" onClick={() => keep(wsId, { project: null })}>
          {t(($) => $.filter.all)}
        </Button>
      </div>
    );
  } else {
    detail = <p className="px-6 py-10 text-center text-body text-muted-foreground">{t(($) => $.closed)}</p>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col @2xl/pilot:flex-row">
      <div className="flex max-h-[40%] shrink-0 flex-col border-b @2xl/pilot:max-h-none @2xl/pilot:w-72 @2xl/pilot:border-r @2xl/pilot:border-b-0 @4xl/pilot:w-[22.5rem]">
        {plan.missing.length > 0 && (
          <p role="alert" className="px-4 pt-2 text-caption text-warning">
            {tPlan(($) => $.missing, { parts: listText(plan.missing.map((part) => tPlan(($) => $.part[part]))) })}
          </p>
        )}
        {inbox.isError && !inbox.data && (
          <p role="alert" className="px-4 pt-2 text-caption text-warning">
            {t(($) => $.news.failed)}
          </p>
        )}
        {shown.length === 0 && <p className="px-4 py-3 text-caption text-muted-foreground">{t(($) => $.empty.title)}</p>}
        <PilotList
          wsId={wsId}
          rows={rows}
          selected={cursor?.key ?? null}
          onSelect={select}
          projectTitleOf={projectTitleOf}
          news={newsActions}
          initialScroll={place?.scroll ?? null}
          onLeave={(scroll) => keep(wsId, { scroll })}
          focus={focus}
        />
        {picks.length > 1 && <p className="hidden shrink-0 px-4 py-2 text-micro text-faint-foreground @2xl/pilot:block">{t(($) => $.keys)}</p>}
      </div>
      <div ref={reader} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {detail}
      </div>
    </div>
  );
}

function PilotSkeleton() {
  return (
    <div aria-busy="true" data-testid="pilot-loading" className="flex min-h-0 flex-1 flex-col @2xl/pilot:flex-row">
      <div className="flex shrink-0 flex-col gap-2 p-3 @2xl/pilot:w-72 @2xl/pilot:border-r @4xl/pilot:w-[22.5rem]">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-14 w-full rounded-lg" />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    </div>
  );
}

/** Nothing to decide: say so, and what goes on without the person. */
function Settled({ running }: { running: number }) {
  const { t } = useT("pilot");
  return (
    <div data-testid="pilot-settled" className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <h2 className="text-title font-semibold text-foreground">{t(($) => $.empty.title)}</h2>
      <p className="text-body text-muted-foreground">
        {running > 0 ? t(($) => $.empty.running, { count: running }) : t(($) => $.empty.idle)}
      </p>
    </div>
  );
}

/** What the agents did: their day, then what changed, day by day. */
function Done({ wsId, decisions }: { wsId: string; decisions: Decisions }) {
  const { plan } = decisions;
  const { available, main } = useMainAgent(wsId, useProjectPlace());
  const { byAgent } = useWorkspacePresenceMap(wsId);
  // The one spoken to first, then those at work, so the first rows are the ones that matter.
  const agents = useMemo(() => {
    const rank = (id: string) => (id === main?.id ? 0 : byAgent.get(id)?.workload === "working" ? 1 : 2);
    return [...available].sort((a, b) => rank(a.id) - rank(b.id));
  }, [available, main, byAgent]);
  const project = usePilotPlaceStore((s) => s.places[wsId]?.doneProject ?? null);
  const keep = usePilotPlaceStore((s) => s.keep);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6">
        <PilotRidges wsId={wsId} agents={agents} cards={plan.cards} now={plan.now} />
        <DoneLog projects={plan.projects} project={project} onProject={(next) => keep(wsId, { doneProject: next })} now={plan.now} />
      </div>
    </div>
  );
}
