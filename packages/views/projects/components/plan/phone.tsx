"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@multica/ui/components/ui/alert-dialog";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { ChevronLeft, ChevronRight } from "@multica/ui/icons";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { readCriteria } from "@multica/core/issues/criteria";
import { issueDetailOptions, issueKeys, issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { approvalTarget, forYou, saidLast, type PlanCard } from "@multica/core/projects/plan";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { NEXT_TRAIN_KEY, isForNextTrain } from "@multica/core/projects/train";
import type { Issue, TimelineEntry } from "@multica/core/types";
import { ReadonlyContent } from "../../../editor";
import { useT } from "../../../i18n";
import { useStepLabels } from "../../../issues/utils/step-label";
import { AgentQuestionBody, commentQuestion, isOpenQuestion } from "../../../issues/components/agent-question-card";
import { CriteriaSection } from "../../../issues/components/criteria/criteria-section";
import { PageHeader } from "../../../layout/page-header";
import { AppLink, useNavigation } from "../../../navigation";
import { ApproveDialog, useApproval } from "./approve-dialog";
import { DecisionForm } from "./decision-row";
import { useClock } from "./plan-text";
import { usePlan, type Plan } from "./use-plan";

const NO_ENTRIES: TimelineEntry[] = [];

function subscribeOnline(change: () => void) {
  window.addEventListener("online", change);
  window.addEventListener("offline", change);
  return () => {
    window.removeEventListener("online", change);
    window.removeEventListener("offline", change);
  };
}
const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

/** Said at the top of the page: what is shown may be old, and nothing leaves. */
function Connection({ plan }: { plan: Plan }) {
  const { t } = useT("plan");
  const clock = useClock();
  const online = useOnline();
  if (online && !plan.silentSince) return null;
  return (
    <p role="alert" className="border-b bg-warning-soft px-4 py-2 text-body text-warning">
      {online ? t(($) => $.phone.no_answer, { time: clock(plan.silentSince!) }) : t(($) => $.phone.offline)}
    </p>
  );
}

function useWhat(): (card: PlanCard, pull?: { number: number }) => string {
  const { t } = useT("plan");
  const stepName = useStepLabels(useWorkspaceId());
  return (card, pull) => {
    switch (card.ask) {
      case "answer":
        return t(($) => $.you.answer);
      case "decide":
        return t(($) => $.decision.what);
      case "approve":
        return stepName(card.issue, card.issue.status);
      case "review":
        return pull ? t(($) => $.you.read_pull, { number: pull.number }) : t(($) => $.you.read);
      case "unblock":
        return t(($) => $.you.unblock);
      default:
        return t(($) => $.you.work);
    }
  };
}

const openPull = (plan: Plan, issueId: string) => plan.pullsByIssue[issueId]?.find((p) => p.state === "open" || p.state === "draft");

/**
 * What waits for the member, on a phone. `inbox` takes the page when the link
 * is to a card that waits for nothing.
 */
export function PhonePlan({ issueId, inbox }: { issueId: string | null; inbox: ReactNode }) {
  const { t } = useT("plan");
  const plan = usePlan(useWorkspaceId());
  if (issueId) {
    const card = plan.cards.find((one) => (one.issue.id === issueId || one.issue.identifier === issueId) && one.ask !== null);
    if (card) return <Decision card={card} plan={plan} />;
    if (!plan.loading) return inbox;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader>
        <h1 className="min-w-0 flex-1 truncate text-label font-medium">{t(($) => $.you.title)}</h1>
      </PageHeader>
      <Connection plan={plan} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {plan.failed ? (
          <div role="alert" className="flex items-center gap-3 p-4 text-body text-muted-foreground">
            {t(($) => $.load_failed)}
            <Button size="lg" variant="outline" onClick={plan.retry}>
              {t(($) => $.retry)}
            </Button>
          </div>
        ) : plan.loading ? (
          <div className="space-y-3 p-4" data-testid="plan-loading">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <Waiting cards={forYou(plan.cards)} plan={plan} />
        )}
      </div>
    </div>
  );
}

function Waiting({ cards, plan }: { cards: readonly PlanCard[]; plan: Plan }) {
  const { t } = useT("plan");
  if (cards.length === 0) return <p data-testid="plan-nothing" className="p-4 text-body text-muted-foreground">{t(($) => $.you.nothing)}</p>;
  return (
    <ul className="divide-y pb-[env(safe-area-inset-bottom)]">
      {cards.map((card) => (
        <WaitingRow key={card.issue.id} card={card} plan={plan} />
      ))}
    </ul>
  );
}

/** Whether the member already answered this card, and the agent did not react yet. */
function useSaid(card: PlanCard, plan: Plan): boolean {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const agentId = card.ask === "approve" ? (approvalTarget(plan.workflowOf(card.issue), card.issue.status, plan.isAside)?.id ?? null) : null;
  const { data } = useQuery({ ...issueTimelineOptions(card.issue.id), enabled: agentId !== null });
  return agentId !== null && userId !== null && saidLast(data ?? NO_ENTRIES, userId, agentId);
}

function WaitingRow({ card, plan }: { card: PlanCard; plan: Plan }) {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  const what = useWhat();
  const said = useSaid(card, plan);
  const { issue } = card;
  return (
    <li data-phone-ask={said ? "sent" : card.ask}>
      <AppLink
        href={`${paths.inbox()}?issue=${issue.id}`}
        className="flex min-h-14 items-center gap-3 px-4 py-3 text-body outline-none active:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1">
          <span className={said ? "block text-muted-foreground" : "block font-semibold"}>
            {said ? t(($) => $.phone.sent) : what(card, openPull(plan, issue.id))}
          </span>
          <span className="block break-words text-muted-foreground">
            <span className="tabular-nums">{issue.identifier}</span> {issue.title}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </AppLink>
    </li>
  );
}

/** One card: what is asked, the proofs, the whole text, and what the member can do at the bottom. */
function Decision({ card, plan }: { card: PlanCard; plan: Plan }) {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const what = useWhat();
  const wsId = useWorkspaceId();
  const { issue } = card;
  const detail = useQuery(issueDetailOptions(wsId, issue.id));
  const { data: timeline = NO_ENTRIES } = useQuery(issueTimelineOptions(issue.id));
  const pull = openPull(plan, issue.id);
  const asked = plan.questionByIssue.get(issue.id);
  const entry = card.ask === "answer" ? (timeline.find((e) => e.id === asked && isOpenQuestion(e)) ?? timeline.findLast(isOpenQuestion)) : undefined;
  const question = entry ? commentQuestion(entry) : null;
  const full = detail.data;
  const cardHref = paths.issueDetail(issueRouteRef(issue));
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="phone-decision">
      <PageHeader>
        <Button size="sm" variant="ghost" className="-ml-2 min-h-11 text-muted-foreground" render={<AppLink href={paths.inbox()} />} nativeButton={false}>
          <ChevronLeft />
          {t(($) => $.phone.back)}
        </Button>
        <span className="ml-auto text-label tabular-nums text-muted-foreground">{issue.identifier}</span>
      </PageHeader>
      <Connection plan={plan} />
      <div className="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-4 break-words">
        <div>
          <p className="text-body font-semibold">{what(card, pull)}</p>
          <h1 className="text-title font-semibold">{full?.title ?? issue.title}</h1>
        </div>
        {entry && question && <AgentQuestionBody issueId={issue.id} entry={entry} question={question} />}
        {pull && <PullFacts issueId={issue.id} number={pull.number} timeline={timeline} />}
        {full && <CriteriaSection issue={full} timeline={timeline} onComment={(id) => push(`${cardHref}#comment-${id}`)} />}
        {detail.isError && !full ? (
          <div role="alert" className="flex items-center gap-3 text-body text-muted-foreground">
            {t(($) => $.load_failed)}
            <Button size="lg" variant="outline" onClick={() => void detail.refetch()}>
              {t(($) => $.retry)}
            </Button>
          </div>
        ) : full ? (
          full.description && <ReadonlyContent content={full.description} />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
        {card.ask === "decide" && <DecisionForm card={card} plan={plan} large onDone={() => push(paths.inbox())} />}
        <AppLink href={cardHref} className="flex min-h-11 items-center text-body text-muted-foreground underline underline-offset-4">
          {t(($) => $.phone.open_card)}
        </AppLink>
      </div>
      <Actions card={card} plan={plan} full={full} timeline={timeline} />
    </div>
  );
}

function PullFacts({ issueId, number, timeline }: { issueId: string; number: number; timeline: readonly TimelineEntry[] }) {
  const { t } = useT("plan");
  const words = usePlanStore((s) => s.settings.verdictTable);
  const { data } = useQuery(issuePullRequestsOptions(issueId));
  const pull = data?.pull_requests.find((p) => p.number === number);
  const result = readCriteria(timeline, words)?.result;
  return (
    <p className="text-body text-muted-foreground">
      {result && (
        <span className={result.met === result.total ? "text-success" : "text-warning"}>{t(($) => $.you.criteria, { met: result.met, total: result.total })}. </span>
      )}
      {pull?.snapshot_available && !!pull.checks_failed && <span className="text-destructive">{t(($) => $.you.checks_failed, { count: pull.checks_failed })}. </span>}
      {pull && (
        <a href={pull.html_url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">
          {t(($) => $.phone.open_pull)}
        </a>
      )}
    </p>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 flex-col gap-2 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{children}</div>;
}

function Actions({ card, plan, full, timeline }: { card: PlanCard; plan: Plan; full: Issue | undefined; timeline: readonly TimelineEntry[] }) {
  const { t } = useT("plan");
  const approval = useApproval(plan)(card.issue);
  const said = useSaid(card, plan);
  const [asking, setAsking] = useState(false);
  const stepName = useStepLabels(useWorkspaceId());
  const { issue } = card;
  const pull = openPull(plan, issue.id);
  if (card.ask === "approve") {
    // Nothing is approved unread: a task with no text is answered on the task.
    if (!approval || (full && !full.description?.trim())) return null;
    // The same until the agent writes again: after a lost answer, a second try posts nothing twice.
    const last = timeline.findLast((e) => e.type === "comment" && e.actor_type === "agent")?.id ?? "";
    return (
      <Bar>
        {said ? (
          <p role="status" className="py-2 text-center text-body text-muted-foreground">{t(($) => $.phone.sent)}</p>
        ) : (
          <Button className="h-11 w-full" disabled={!full} onClick={() => setAsking(true)}>
            {t(($) => $.phone.go)}
          </Button>
        )}
        {asking && full && (
          <ApproveDialog issue={full} approval={approval} step={stepName(issue, issue.status)} seen={full.description ?? ""} sendKey={`plan-go-${issue.id}-${last}`} onClose={() => setAsking(false)} />
        )}
      </Bar>
    );
  }
  if (card.ask === "review" && pull && full) return <TrainChoice issue={full} number={pull.number} />;
  return null;
}

/** Marks the card for the next train. The train itself starts on the computer. */
function TrainChoice({ issue, number }: { issue: Issue; number: number }) {
  const { t } = useT("plan");
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  const [asking, setAsking] = useState(false);
  const added = isForNextTrain(issue, number);
  const mark = useMutation({
    mutationFn: (value: number) => api.setIssueMetadata(issue.id, NEXT_TRAIN_KEY, value),
    // Sent now or not at all: never later, when the network comes back.
    networkMode: "always",
    onSuccess: () => setAsking(false),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: issueKeys.detail(wsId, issue.id) }), qc.invalidateQueries({ queryKey: issueKeys.tableAll(wsId) })]),
  });
  const failed = mark.isError && (
    <p role="alert" className="text-body text-destructive">
      {t(($) => $.phone.failed)}
    </p>
  );
  return (
    <Bar>
      {added ? (
        <div className="flex items-center gap-3">
          <p role="status" className="flex-1 text-body">{t(($) => $.phone.train_added)}</p>
          <Button className="h-11" variant="outline" disabled={mark.isPending} onClick={() => mark.mutate(0)}>
            {t(($) => $.phone.train_remove)}
          </Button>
        </div>
      ) : (
        <Button className="h-11 w-full" onClick={() => setAsking(true)}>
          {t(($) => $.phone.train_add)}
        </Button>
      )}
      {!asking && failed}
      <AlertDialog open={asking} onOpenChange={(open) => !mark.isPending && setAsking(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(($) => $.phone.train_ask, { number })}</AlertDialogTitle>
            <AlertDialogDescription>{t(($) => $.phone.train_text)}</AlertDialogDescription>
          </AlertDialogHeader>
          {failed}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mark.isPending}>{t(($) => $.approve.cancel)}</AlertDialogCancel>
            <Button disabled={mark.isPending} onClick={() => mark.mutate(number)}>
              {t(($) => $.phone.train_yes)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Bar>
  );
}
