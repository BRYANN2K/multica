"use client";

// Pilot: what waits for the person on the left, the one decision being read on
// the right. The whole plan and what was done are one tab away.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useWorkspacePresenceMap } from "@multica/core/agents";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { withoutStart, type PlanCard } from "@multica/core/projects/plan";
import type { IssueWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { ArrowUpRight, Bell, Gauge, Settings } from "@multica/ui/icons";
import { useHostNav } from "../../../extensions/host-nav";
import { useHostSettings } from "../../../extensions/host-settings";
import { SegmentedToggle } from "../../../common/segmented-toggle";
import { useT } from "../../../i18n";
import { inboxTabHref } from "../../../inbox/components/inbox-view";
import { IssuePeekHost } from "../../../issues/components/issue-peek";
import { AppLink, useNavigation } from "../../../navigation";
import { useMainAgent, useProjectPlace } from "../../../window/use-main-agent";
import { RESULTS_PATH } from "../scoreboard/results-path";
import { useOpenCard } from "./for-you";
import { PilotDetail } from "./pilot-detail";
import { PilotList, pilotRows, type PilotRow } from "./pilot-list";
import { PilotRidges } from "./pilot-ridges";
import { PilotWords } from "./pilot-words";
import { PlanLog } from "./plan-log";
import { useAgentName, useListText } from "./plan-text";
import { PlanView } from "./plan-view";
import { useDecisions, type Decisions } from "./use-decisions";

export type PilotTab = "todo" | "all" | "done";

export function PilotPage() {
  const { searchParams } = useNavigation();
  const asked = searchParams.get("plan");
  const tab: PilotTab = asked === "all" || asked === "done" ? asked : "todo";
  const wsId = useWorkspaceId();
  const decisions = useDecisions(wsId);
  return (
    // The box under the main agent's words shares the decision's column.
    <div className="@container/pilot flex min-h-0 flex-1 flex-col [--chat-column-max:48rem]">
      <PilotHeader tab={tab} count={decisions.loading ? null : decisions.list.length} />
      <IssuePeekHost>
        {tab === "all" ? <PlanView /> : tab === "done" ? <Done wsId={wsId} decisions={decisions} /> : <ToDecide wsId={wsId} decisions={decisions} />}
      </IssuePeekHost>
    </div>
  );
}

function PilotHeader({ tab, count }: { tab: PilotTab; count: number | null }) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const paths = useWorkspacePaths();
  const { replace } = useNavigation();
  // Only the desktop app watches cards, so only it has something to set.
  const hasSettings = useHostSettings().some((page) => page.value === "plan");
  const hasResults = useHostNav().some((page) => page.path === RESULTS_PATH);
  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1.5">
      <h1 className="truncate text-label font-medium">{t(($) => $.heading)}</h1>
      <span aria-live="polite" className="mr-auto shrink-0 text-caption text-muted-foreground tabular-nums">
        {count === null ? null : t(($) => $.count, { count })}
      </span>
      <SegmentedToggle<PilotTab>
        value={tab}
        onChange={(next) => replace(next === "todo" ? paths.inbox() : `${paths.inbox()}?plan=${next}`)}
        options={[
          ["todo", t(($) => $.tabs.todo)],
          ["all", t(($) => $.tabs.plan)],
          ["done", t(($) => $.tabs.done)],
        ]}
      />
      <span className="flex items-center">
        {hasResults && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={tPlan(($) => $.score.title)}
            title={tPlan(($) => $.score.title)}
            render={<AppLink href={paths.host(RESULTS_PATH)} />}
            nativeButton={false}
          >
            <Gauge />
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={tPlan(($) => $.notifications)}
          title={tPlan(($) => $.notifications)}
          render={<AppLink href={inboxTabHref(paths, "inbox")} />}
          nativeButton={false}
        >
          <Bell />
        </Button>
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
      </span>
    </header>
  );
}

function useProjectTitle(decisions: Decisions) {
  const { projects } = decisions.plan;
  const titles = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);
  return (card: PlanCard) => (card.issue.project_id ? titles.get(card.issue.project_id) : undefined);
}

function ToDecide({ wsId, decisions }: { wsId: string; decisions: Decisions }) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const listText = useListText();
  const { list, notes, markDone, plan, loading } = decisions;
  const projectTitleOf = useProjectTitle(decisions);
  const { main, sessions } = useMainAgent(wsId, useProjectPlace());
  const running = useMemo(
    () =>
      plan.cards
        .filter((card) => card.group === "running")
        .map((card) => ({
          card,
          agentId: plan.tasksByIssue.get(card.issue.id)?.find((task) => task.status === "running")?.agent_id ?? null,
        })),
    [plan.cards, plan.tasksByIssue],
  );
  const rows = useMemo(() => pilotRows(list, running, main?.id ?? null), [list, running, main?.id]);
  const picks = useMemo(() => rows.filter((row): row is Exclude<PilotRow, { kind: "head" }> => row.kind !== "head"), [rows]);

  // What was read stays read; once it is settled, the one that took its place is.
  const [picked, setPicked] = useState<string | null>(null);
  const place = useRef(0);
  const found = picks.findIndex((row) => row.key === picked);
  const index = found >= 0 ? found : Math.min(place.current, Math.max(0, picks.length - 1));
  const current = found >= 0 || list.length > 0 ? picks[index] : undefined;
  useEffect(() => {
    place.current = index;
    if (current && current.key !== picked) setPicked(current.key);
  }, [index, current, picked]);

  const reader = useRef<HTMLDivElement>(null);
  useEffect(() => {
    reader.current?.scrollTo?.({ top: 0 });
  }, [current?.key]);

  // J and K, or the arrows from the list, read the next one without deciding.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=radiogroup], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      const arrows = !!target?.closest("[data-pilot-row]");
      const by = event.key === "j" || (arrows && event.key === "ArrowDown") ? 1 : event.key === "k" || (arrows && event.key === "ArrowUp") ? -1 : 0;
      const next = by ? picks[index + by] : undefined;
      if (!next) return;
      event.preventDefault();
      setPicked(next.key);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [picks, index]);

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
  if (current?.kind === "words" && main) {
    detail = (
      <PilotWords key={main.id} wsId={wsId} agent={main} sessions={sessions}>
        {null}
      </PilotWords>
    );
  } else {
    detail = (
      <div ref={reader} className="min-h-0 flex-1 overflow-y-auto">
        {current?.kind === "decision" ? (
          <PilotDetail
            key={current.key}
            decision={current.decision}
            plan={plan}
            note={current.decision.card ? notes.get(current.decision.card) : undefined}
            projectTitle={current.decision.card ? projectTitleOf(current.decision.card) : undefined}
            onDone={() => markDone(current.decision)}
          />
        ) : current?.kind === "running" ? (
          <Running card={current.card} agentId={current.agentId} projectTitle={projectTitleOf(current.card)} />
        ) : (
          <Settled running={running.length} />
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col @2xl/pilot:flex-row">
      <div className="flex max-h-[40%] shrink-0 flex-col border-b @2xl/pilot:max-h-none @2xl/pilot:w-72 @2xl/pilot:border-r @2xl/pilot:border-b-0 @4xl/pilot:w-[22.5rem]">
        {plan.missing.length > 0 && (
          <p role="alert" className="px-4 pt-2 text-caption text-warning">
            {tPlan(($) => $.missing, { parts: listText(plan.missing.map((part) => tPlan(($) => $.part[part]))) })}
          </p>
        )}
        {rows.length === 0 ? (
          <p className="px-4 py-3 text-caption text-muted-foreground">{t(($) => $.empty.title)}</p>
        ) : (
          <>
            <PilotList rows={rows} selected={current?.key ?? null} onSelect={setPicked} projectTitleOf={projectTitleOf} />
            {picks.length > 1 && (
              <p className="hidden shrink-0 px-4 py-2 text-micro text-faint-foreground @2xl/pilot:block">{t(($) => $.keys)}</p>
            )}
          </>
        )}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{detail}</div>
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

function Running({ card, agentId, projectTitle }: { card: PlanCard; agentId: string | null; projectTitle: string | undefined }) {
  const { t } = useT("pilot");
  const agentName = useAgentName();
  const openCard = useOpenCard();
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 py-6">
      <p className="text-caption text-muted-foreground">
        {agentId ? t(($) => $.running.row, { agent: agentName(agentId) }) : t(($) => $.running.someone)}
      </p>
      <h2 className="text-display-sm font-semibold text-balance break-words">{withoutStart(card.issue.title, projectTitle)}</h2>
      <p className="text-body text-muted-foreground">{t(($) => $.running.hint)}</p>
      <div>
        <Button size="sm" variant="outline" onClick={() => openCard(card.issue)}>
          <ArrowUpRight />
          {card.issue.identifier}
        </Button>
      </div>
    </article>
  );
}

/** What the agents did: their day, then the changes of step that reached the person. */
function Done({ wsId, decisions }: { wsId: string; decisions: Decisions }) {
  const { plan } = decisions;
  const { available, main } = useMainAgent(wsId, useProjectPlace());
  const { byAgent } = useWorkspacePresenceMap(wsId);
  // The one spoken to first, then those at work, so the first rows are the ones that matter.
  const agents = useMemo(() => {
    const rank = (id: string) => (id === main?.id ? 0 : byAgent.get(id)?.workload === "working" ? 1 : 2);
    return [...available].sort((a, b) => rank(a.id) - rank(b.id));
  }, [available, main, byAgent]);
  // The changes of every project that has an open task.
  const projects = useMemo(() => {
    const workflows = new Map<string, IssueWorkflow | null>();
    for (const { issue } of plan.cards) {
      if (issue.project_id && !workflows.has(issue.project_id)) workflows.set(issue.project_id, plan.workflowOf(issue));
    }
    return [...workflows].map(([id, workflow]) => ({ id, workflow }));
  }, [plan]);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6">
        <PilotRidges wsId={wsId} agents={agents} cards={plan.cards} now={plan.now} />
        <PlanLog projects={projects} />
      </div>
    </div>
  );
}
