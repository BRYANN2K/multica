"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { readCriteria } from "@multica/core/issues/criteria";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { openBlockers } from "@multica/core/projects/owner";
import { withoutStart, type PlanCard } from "@multica/core/projects/plan";
import type { ReadingNote } from "@multica/core/projects/reading-order";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { Issue } from "@multica/core/types";
import { useT } from "../../../i18n";
import { AgentQuestionBody, commentQuestion, isOpenQuestion } from "../../../issues/components/agent-question-card";
import { useIssuePeekActions } from "../../../issues/surface/peek-context";
import { useTaskStepLabel } from "../../../issues/utils/step-label";
import { useNavigation } from "../../../navigation";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { ApproveDialog, useApproval } from "./approve-dialog";
import { CardLink, LINKED_ROW, OVER_ROW_LINK, ROW_LINK } from "./card-link";
import { DecisionForm, useDecisionCard } from "./decision-row";
import { usePlanHost } from "./plan-host";
import { useAgentName, useClock, useListText } from "./plan-text";
import { useFirstRows } from "./show-more";
import type { Plan } from "./use-plan";
import { useReadingOrder } from "./use-reading-order";

export function ForYou({ cards, plan, projectTitleOf }: { cards: readonly PlanCard[]; plan: Plan; projectTitleOf: (issue: Issue) => string | undefined }) {
  const { t } = useT("plan");
  const { items, notes } = useReadingOrder(cards, plan);
  const { shown, button } = useFirstRows(items);
  if (cards.length === 0) {
    return (
      <p data-testid="plan-nothing" className="rounded-card border bg-card shadow-surface px-4 py-3 text-body text-muted-foreground">
        {t(($) => $.you.nothing)}
      </p>
    );
  }
  return (
    <section data-plan-group="you" tabIndex={-1} aria-label={t(($) => $.you.title)} className="outline-none scroll-mt-4 overflow-hidden rounded-card border bg-card shadow-surface">
      <h2 className="flex items-baseline gap-2 border-b px-4 py-3 text-body font-semibold">
        {t(($) => $.you.title)}
        <span className="text-caption font-normal tabular-nums text-muted-foreground">{cards.length}</span>
      </h2>
      <ul className="divide-y">
        {shown.map((card, i) => (
          <AskRow key={card.issue.id} card={card} plan={plan} first={i === 0} note={notes.get(card)} title={withoutStart(card.issue.title, projectTitleOf(card.issue))} />
        ))}
      </ul>
      {button}
    </section>
  );
}

interface AskRowProps {
  card: PlanCard;
  plan: Plan;
  first: boolean;
  /** Why a pull request is read before or after another one. */
  note?: ReadingNote;
  title: string;
}

function AskRow(props: AskRowProps) {
  switch (props.card.ask) {
    case "answer":
      return <AnswerRow {...props} />;
    case "decide":
      return <DecideRow {...props} />;
    case "review":
      return <ReviewRow {...props} />;
    case "approve":
      return <ApproveRow {...props} />;
    default:
      return <OpenRow {...props} />;
  }
}

function Row({ card, first, what, title, button, onPress, disabled, expanded, children, below }: {
  card: PlanCard;
  first: boolean;
  /** What there is to do, before the card's title. */
  what: string;
  title: string;
  button: string;
  onPress: () => void;
  disabled?: boolean;
  expanded?: boolean;
  children: ReactNode;
  below?: ReactNode;
}) {
  return (
    <li
      data-plan-ask={card.ask}
      data-peek-target={card.issue.id}
      className={cn(first && "bg-info-soft shadow-[inset_2px_0_0_var(--info)]")}
    >
      <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3", LINKED_ROW)}>
        <div className="min-w-0">
          <p className="text-body">
            <span className="font-semibold">{what}</span>{" "}
            <CardLink card={card.issue} className={cn("text-muted-foreground", ROW_LINK)}>
              <span className="tabular-nums">{card.issue.identifier}</span> {title}
            </CardLink>
          </p>
          <p className={cn("mt-0.5 text-body text-muted-foreground", OVER_ROW_LINK)}>{children}</p>
        </div>
        <span className={OVER_ROW_LINK}>
          <Button size="sm" variant={first ? "default" : "outline"} onClick={onPress} disabled={disabled} aria-expanded={expanded}>
            {button}
          </Button>
        </span>
      </div>
      {below}
    </li>
  );
}

export function useOpenCard() {
  const peek = useIssuePeekActions();
  const { push } = useNavigation();
  const paths = useWorkspacePaths();
  return (issue: Issue) => (peek ? peek.open(issue.id) : push(paths.issueDetail(issueRouteRef(issue))));
}

function AnswerRow({ card, plan, first, title }: AskRowProps) {
  const { t } = useT("plan");
  const agentName = useAgentName();
  const [open, setOpen] = useState(false);
  const openCard = useOpenCard();
  const { data: timeline } = useQuery(issueTimelineOptions(card.issue.id));
  const asked = plan.questionByIssue.get(card.issue.id);
  const entry = timeline?.find((e) => e.id === asked && isOpenQuestion(e)) ?? timeline?.findLast(isOpenQuestion);
  const question = entry ? commentQuestion(entry) : null;
  return (
    <Row
      card={card}
      first={first}
      what={t(($) => $.you.answer)}
      title={title}
      button={t(($) => $.you.button_answer)}
      // The question is answered here, with the same card as on the issue. If it
      // could not be read, the issue itself opens.
      onPress={() => (question ? setOpen(!open) : openCard(card.issue))}
      expanded={question ? open : undefined}
      below={
        open && entry && question ? (
          <div className="mx-4 mb-3 max-w-3xl border-t pt-3">
            <AgentQuestionBody issueId={card.issue.id} entry={entry} question={question} />
          </div>
        ) : null
      }
    >
      {entry && question
        ? t(($) => $.you.asks, { agent: agentName(entry.actor_id), question: question.questions[0]!.title })
        : t(($) => $.you.asks_unread)}
    </Row>
  );
}

function DecideRow({ card, plan, first, title }: AskRowProps) {
  const { t } = useT("plan");
  const [open, setOpen] = useState(false);
  const { choices, freed, others } = useDecisionCard(card, plan);
  return (
    <Row
      card={card}
      first={first}
      what={t(($) => $.decision.what)}
      title={title}
      button={t(($) => $.decision.what)}
      onPress={() => setOpen(!open)}
      expanded={open}
      below={
        open ? (
          <div className="mx-4 mb-3 max-w-3xl border-t pt-3">
            <DecisionForm card={card} plan={plan} onDone={() => setOpen(false)} />
          </div>
        ) : null
      }
    >
      {choices.length > 0 && !open && <span className="block">{choices.join(" / ")}</span>}
      {freed.length > 0
        ? t(($) => $.decision.frees_count, { count: freed.length })
        : others.length > 0
          ? t(($) => $.decision.holds_count, { count: others.length })
          : t(($) => $.decision.holds_none)}
    </Row>
  );
}

/** What is known of the work to review: its pull request, the last check of its criteria, its checks. */
export function useReviewFacts(card: PlanCard, plan: Plan) {
  const { t } = useT("plan");
  const pull = plan.pullsByIssue[card.issue.id]?.find((p) => p.state === "open" || p.state === "draft");
  const { data: timeline } = useQuery(issueTimelineOptions(card.issue.id));
  const { data: detail } = useQuery({ ...issuePullRequestsOptions(card.issue.id), enabled: !!pull });
  const words = usePlanStore((s) => s.settings.verdictTable);
  const criteria = timeline ? readCriteria(timeline, words) : null;
  const full = pull && detail?.pull_requests.find((p) => p.id === pull.id);
  const result = criteria?.result;

  const facts: ReactNode[] = [];
  if (result) {
    facts.push(
      <span key="ac" className={result.met === result.total ? "text-success" : "text-warning"}>
        {t(($) => $.you.criteria, { met: result.met, total: result.total })}
      </span>,
    );
  } else if (criteria) {
    facts.push(<CriteriaLink key="ac" card={card.issue} commentId={criteria.commentId} />);
  }
  if (full?.snapshot_available && full.checks_total) {
    facts.push(
      full.checks_failed ? (
        <span key="ci" className="text-destructive">{t(($) => $.you.checks_failed, { count: full.checks_failed })}</span>
      ) : full.checks_running ? (
        <span key="ci">{t(($) => $.you.checks_running)}</span>
      ) : full.checks_passed === full.checks_total ? (
        <span key="ci">{t(($) => $.you.checks_ok)}</span>
      ) : null,
    );
  }
  return { pull, criteria: result ?? null, facts: facts.filter(Boolean) };
}

function ReviewRow({ card, plan, first, note, title }: AskRowProps) {
  const { t } = useT("plan");
  const host = usePlanHost();
  const openCard = useOpenCard();
  const { pull, facts: shown } = useReviewFacts(card, plan);

  return (
    <Row
      card={card}
      first={first}
      what={pull ? t(($) => $.you.read_pull, { number: pull.number }) : t(($) => $.you.read)}
      title={title}
      button={pull && host.openReview ? t(($) => $.you.button_review) : t(($) => $.you.button_open)}
      onPress={() => (pull && host.openReview ? host.openReview(card.issue.id) : openCard(card.issue))}
    >
      {shown.length > 0
        ? shown.map((fact, i) => (
            <span key={i}>
              {i > 0 && ", "}
              {fact}
            </span>
          ))
        : t(($) => (pull ? $.you.no_check : $.you.no_pull))}
      {note && <ReadingReason note={note} />}
    </Row>
  );
}

export function ReadingReason({ note }: { note: ReadingNote }) {
  const { t } = useT("plan");
  const list = useListText();
  const pulls = list(note.numbers.map((number) => `#${number}`));
  return (
    <span data-testid="reading-reason" className="block text-foreground">
      {note.kind === "built" ? t(($) => $.you.read_built, { pulls }) : t(($) => $.you[note.kind === "first" ? "read_first" : "read_after"], { count: note.files, pulls })}
    </span>
  );
}

/** The last check could not be read with certainty: a link, and no number. */
function CriteriaLink({ card, commentId }: { card: Issue; commentId: string }) {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  return (
    <button
      type="button"
      onClick={() => push(`${paths.issueDetail(issueRouteRef(card))}#comment-${commentId}`)}
      className="rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
    >
      {t(($) => $.you.criteria_link)}
    </button>
  );
}

function ApproveRow({ card, plan, first, title }: AskRowProps) {
  const { t } = useT("plan");
  const list = useListText();
  const openCard = useOpenCard();
  const [asking, setAsking] = useState(false);
  const approval = useApproval(plan)(card.issue);
  const blockers = openBlockers(card.issue).map((b) => b.identifier);
  const wsId = useWorkspaceId();
  const step = useTaskStepLabel(card.issue)(card.issue.status);
  // The lists carry no text: without one there is nothing to approve.
  const text = useQuery({ ...issueDetailOptions(wsId, card.issue.id), enabled: !!approval }).data?.description ?? "";
  const approvable = !!approval && !!text.trim();
  return (
    <Row
      card={card}
      first={first}
      what={step}
      title={title}
      button={approvable ? t(($) => $.you.button_approve) : t(($) => $.you.button_open)}
      onPress={() => (approvable ? setAsking(true) : openCard(card.issue))}
      below={asking && approvable ? <ApproveDialog issue={card.issue} approval={approval} step={step} seen={text} onClose={() => setAsking(false)} /> : null}
    >
      {!approvable
        ? null
        : blockers.length > 0
          ? t(($) => $.you.approve_held, { cards: list(blockers) })
          : t(($) => $.you.approve_ready, { agent: approval.agent.name })}
    </Row>
  );
}

function OpenRow({ card, first, title }: AskRowProps) {
  const { t } = useT("plan");
  const clock = useClock();
  const openCard = useOpenCard();
  const stopped = card.ask === "unblock";
  return (
    <Row
      card={card}
      first={first}
      what={t(($) => (stopped ? $.you.unblock : $.you.work))}
      title={title}
      button={t(($) => $.you.button_open)}
      onPress={() => openCard(card.issue)}
    >
      {t(($) => (stopped ? $.you.unblock_hint : $.you.work_hint), { time: clock(card.issue.last_activity_at ?? card.issue.updated_at) })}
    </Row>
  );
}
