"use client";

import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueEnvironmentsOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { openBlockers } from "@multica/core/projects/owner";
import { forYou, specAgent, withoutStart, type PlanCard } from "@multica/core/projects/plan";
import type { ReadingNote } from "@multica/core/projects/reading-order";
import { isTrainLive, trainCandidates, type TrainApi, type TrainCandidate, type TrainPlan } from "@multica/core/projects/train";
import { Button } from "@multica/ui/components/ui/button";
import { HoldButton } from "@multica/ui/components/ui/hold-button";
import {
  ChevronLeft,
  ChevronRight,
  CircleUser,
  FileText,
  GitPullRequest,
  MessageCircle,
  Zap,
  type IconComponent,
} from "@multica/ui/icons";
import { UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { AgentQuestionBody, commentQuestion, isOpenQuestion } from "../../../issues/components/agent-question-card";
import { useWindowHost } from "../../../window/window-host";
import { ApproveDialog } from "./approve-dialog";
import { DecisionForm, useDecisionCard } from "./decision-row";
import { ReadingReason, useOpenCard, useReviewFacts } from "./for-you";
import { usePlanHost } from "./plan-host";
import { useAgentName, useClock, useListText } from "./plan-text";
import { Refusal, RUNS_KEY, useHolds, useReasonText, useTrainRuns } from "./train";
import type { Plan } from "./use-plan";
import { useReadingOrder } from "./use-reading-order";

/** A card asking for something else is another decision. */
const keyOf = (card: PlanCard) => `${card.issue.id}:${card.ask}`;

/** What waits for the person, one at a time, without what they just did. */
export function useDeck(plan: Plan) {
  const { train } = usePlanHost();
  const runs = useTrainRuns(train);
  const cards = useMemo(() => forYou(plan.cards), [plan.cards]);
  const { items, notes } = useReadingOrder(cards, plan);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const list = useMemo(() => {
    // What is on a train that runs waits for nobody.
    const onTrain = new Set(runs.filter(isTrainLive).flatMap((run) => run.cars.map((car) => `${run.repo}#${car.number}`)));
    return items.filter(
      (card) =>
        !done.has(keyOf(card)) &&
        !(card.ask === "review" && plan.pullsByIssue[card.issue.id]?.some((p) => onTrain.has(`${p.repo_owner}/${p.repo_name}#${p.number}`))),
    );
  }, [items, done, runs, plan.pullsByIssue]);
  return { list, notes, markDone: (card: PlanCard) => setDone((old) => new Set(old).add(keyOf(card))) };
}

type Move = { present: ReadonlySet<string>; step: number };

export function PilotDeck({
  plan,
  deck,
  projectTitleOf,
}: {
  plan: Plan;
  deck: ReturnType<typeof useDeck>;
  projectTitleOf: (card: PlanCard) => string | undefined;
}) {
  const { t } = useT("pilot");
  const reduce = useReducedMotion();
  const { list, notes, markDone } = deck;
  const [at, setAt] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const index = Math.max(0, list.findIndex((card) => keyOf(card) === at));
  const card = list[index];
  const box = useRef<HTMLDivElement>(null);
  const move: Move = { present: new Set(list.map(keyOf)), step };

  if (!card) {
    return (
      <p data-testid="pilot-settled" className="rounded-xl bg-card px-4 py-6 text-center text-body text-muted-foreground ring-1 ring-border">
        {t(($) => $.deck.settled)}
      </p>
    );
  }

  const browse = (by: number) => {
    const next = list[index + by];
    if (!next) return;
    setStep(by);
    setAt(keyOf(next));
  };
  const done = () => {
    markDone(card);
    // The button that did it leaves with its card.
    box.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.target as HTMLElement).closest("input, textarea, [role=radiogroup], [contenteditable=true]")) return;
    if (event.key === "ArrowRight") browse(1);
    else if (event.key === "ArrowLeft") browse(-1);
    else return;
    event.preventDefault();
  };
  const behind = Math.min(2, list.length - 1 - index);

  return (
    <section aria-label={t(($) => $.deck.title)} className="flex flex-col gap-2">
      <div
        ref={box}
        tabIndex={0}
        onKeyDown={onKeyDown}
        role="group"
        aria-label={t(($) => $.deck.position, { at: index + 1, total: list.length })}
        className="relative rounded-xl pb-3 outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
      >
        {behind > 1 && <div aria-hidden className="absolute inset-x-6 bottom-0 h-8 rounded-xl bg-card opacity-40 ring-1 ring-border" />}
        {behind > 0 && <div aria-hidden className="absolute inset-x-3 bottom-1 h-8 rounded-xl bg-card opacity-70 ring-1 ring-border" />}
        <AnimatePresence mode="popLayout" initial={false} custom={move}>
          <Leaving key={keyOf(card)} id={keyOf(card)} move={move} instant={reduce}>
            <DeckCard
              card={card}
              plan={plan}
              note={notes.get(card)}
              title={withoutStart(card.issue.title, projectTitleOf(card))}
              onDone={done}
            />
          </Leaving>
        </AnimatePresence>
      </div>
      {list.length > 1 && (
        <div className="flex items-center justify-end gap-1 text-caption text-faint-foreground">
          <Button size="icon-xs" variant="ghost" aria-label={t(($) => $.deck.previous)} disabled={index === 0} onClick={() => browse(-1)}>
            <ChevronLeft />
          </Button>
          <span aria-live="polite" className="tabular-nums">
            {t(($) => $.deck.count, { at: index + 1, total: list.length })}
          </span>
          <Button size="icon-xs" variant="ghost" aria-label={t(($) => $.deck.next)} disabled={index === list.length - 1} onClick={() => browse(1)}>
            <ChevronRight />
          </Button>
        </div>
      )}
    </section>
  );
}

/** A card done leaves upward; one looked past slides aside. */
function Leaving({ id, move, instant, children }: { id: string; move: Move; instant: boolean; children: ReactNode }) {
  const variants = {
    enter: move.step === 0 ? { opacity: 0.5, y: 12, x: 0, scale: 0.97 } : { opacity: 0, y: 0, x: 24 * move.step, scale: 1 },
    shown: { opacity: 1, y: 0, x: 0, scale: 1 },
    leave: (now: Move) =>
      now.present.has(id) ? { opacity: 0, y: 0, x: -24 * now.step, scale: 1 } : { opacity: 0, y: -16, x: 0, scale: 0.97 },
  };
  return (
    <motion.div
      custom={move}
      variants={variants}
      initial="enter"
      animate="shown"
      exit="leave"
      transition={{ duration: instant ? 0 : UI_MOTION_DURATION.narrative, ease: UI_EASE_OUT }}
      className="relative w-full"
    >
      {children}
    </motion.div>
  );
}

interface DeckCardProps {
  card: PlanCard;
  plan: Plan;
  note: ReadingNote | undefined;
  /** Without the project's name in front. */
  title: string;
  onDone: () => void;
}

function DeckCard(props: DeckCardProps) {
  switch (props.card.ask) {
    case "answer":
      return <Answer {...props} />;
    case "decide":
      return <Decide {...props} />;
    case "review":
      return <Review {...props} />;
    case "approve":
      return <Approve {...props} />;
    default:
      return <Open {...props} />;
  }
}

function Frame({
  card,
  title,
  icon: Icon,
  tone,
  kind,
  facts,
  children,
  actions,
}: {
  card: PlanCard;
  title: string;
  icon: IconComponent;
  tone: "success" | "warning";
  /** What there is to do, in two words. */
  kind: string;
  facts?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const openCard = useOpenCard();
  return (
    <article data-glass-cover data-pilot-ask={card.ask} className="flex flex-col gap-3 rounded-xl bg-card p-4 shadow-surface ring-1 ring-border">
      <header className="flex items-start gap-3">
        <span
          aria-hidden
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full border-2",
            tone === "success" ? "border-success text-success" : "border-warning text-warning",
          )}
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-body font-semibold text-pretty">
            <button type="button" onClick={() => openCard(card.issue)} className="rounded-sm text-left outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid">
              <span className="text-muted-foreground tabular-nums">{card.issue.identifier}</span> {title}
            </button>
          </h2>
          {facts && <p className="text-caption text-muted-foreground">{facts}</p>}
        </div>
        <span className="shrink-0 text-caption text-faint-foreground">{kind}</span>
      </header>
      {children && <div className="max-h-80 overflow-y-auto text-body text-muted-foreground">{children}</div>}
      <footer className="flex flex-wrap items-center gap-2 empty:hidden">
        {actions}
        <Try issueId={card.issue.id} />
      </footer>
    </article>
  );
}

/** The servers its runs left up, to try the work. */
function Try({ issueId }: { issueId: string }) {
  const { t } = useT("pilot");
  const wsId = useWorkspaceId();
  const host = useWindowHost();
  const { data } = useQuery(issueEnvironmentsOptions(wsId, issueId));
  const servers = (data?.environments ?? []).filter((env) => env.ended_at === null && env.state === "running" && /^https?:\/\//i.test(env.url));
  return servers.map((env) => {
    const label = servers.length > 1 ? t(($) => $.deck.try_named, { name: env.label || env.name }) : t(($) => $.deck.try);
    return host ? (
      <Button key={env.id} size="sm" variant="outline" onClick={() => host.open({ kind: "link", url: env.url }, { beside: true })}>
        {label}
      </Button>
    ) : (
      <Button key={env.id} size="sm" variant="outline" render={<a href={env.url} target="_blank" rel="noreferrer" />} nativeButton={false}>
        {label}
      </Button>
    );
  });
}

function Answer({ card, plan, title }: DeckCardProps) {
  const { t } = useT("pilot");
  const agentName = useAgentName();
  const openCard = useOpenCard();
  const { data: timeline } = useQuery(issueTimelineOptions(card.issue.id));
  const asked = plan.questionByIssue.get(card.issue.id);
  const entry = timeline?.find((e) => e.id === asked && isOpenQuestion(e)) ?? timeline?.findLast(isOpenQuestion);
  const question = entry ? commentQuestion(entry) : null;
  return (
    <Frame
      card={card}
      title={title}
      icon={MessageCircle}
      tone="warning"
      kind={t(($) => $.deck.kind.answer)}
      facts={entry ? t(($) => $.deck.asked_by, { agent: agentName(entry.actor_id) }) : t(($) => $.deck.asks)}
      // Answered here with the same card as on the issue. Unread, the issue opens.
      actions={
        question ? undefined : (
          <Button size="sm" onClick={() => openCard(card.issue)}>
            {t(($) => $.deck.open)}
          </Button>
        )
      }
    >
      {entry && question ? <AgentQuestionBody issueId={card.issue.id} entry={entry} question={question} /> : null}
    </Frame>
  );
}

function Decide({ card, plan, title, onDone }: DeckCardProps) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const { freed, others } = useDecisionCard(card, plan);
  return (
    <Frame
      card={card}
      title={title}
      icon={Zap}
      tone="warning"
      kind={t(($) => $.deck.kind.decide)}
      facts={
        freed.length > 0
          ? tPlan(($) => $.decision.frees_count, { count: freed.length })
          : others.length > 0
            ? tPlan(($) => $.decision.holds_count, { count: others.length })
            : tPlan(($) => $.decision.holds_none)
      }
    >
      <DecisionForm card={card} plan={plan} onDone={onDone} />
    </Frame>
  );
}

function Review({ card, plan, note, title, onDone }: DeckCardProps) {
  const { t } = useT("pilot");
  const host = usePlanHost();
  const openCard = useOpenCard();
  const { pull, criteria, facts } = useReviewFacts(card, plan);
  const held = !!criteria && criteria.met === criteria.total;
  const review = () => (pull && host.openReview ? host.openReview(card.issue.id) : openCard(card.issue));
  const read = (
    <Button size="sm" variant="outline" onClick={review}>
      <FileText />
      {pull && host.openReview ? t(($) => $.deck.review) : t(($) => $.deck.open)}
    </Button>
  );
  const shown = {
    card,
    title,
    icon: GitPullRequest,
    tone: held ? ("success" as const) : ("warning" as const),
    kind: pull ? t(($) => $.deck.kind.pull, { number: pull.number }) : t(($) => $.deck.kind.review),
    facts: facts.length > 0 ? facts.map((fact, i) => <span key={i}>{i > 0 && " · "}{fact}</span>) : undefined,
  };
  const reading = note ? <ReadingReason note={note} /> : null;

  // Merging goes by the train, where the app has one: here a train of one.
  if (host.train && pull?.provider === "github" && pull.state === "open") {
    return <Mergeable shown={shown} plan={plan} train={host.train} number={pull.number} repo={`${pull.repo_owner}/${pull.repo_name}`} read={read} onDone={onDone}>{reading}</Mergeable>;
  }
  return (
    <Frame {...shown} actions={read}>
      {reading}
    </Frame>
  );
}

type Shown = Omit<Parameters<typeof Frame>[0], "children" | "actions">;

function Mergeable({
  shown,
  plan,
  train,
  repo,
  number,
  read,
  onDone,
  children,
}: {
  shown: Shown;
  plan: Plan;
  train: TrainApi;
  repo: string;
  number: number;
  read: ReactNode;
  onDone: () => void;
  children: ReactNode;
}) {
  const runs = useTrainRuns(train);
  const pull = trainCandidates(plan.cards, plan.pullsByIssue, plan.workflowOf)
    .find((one) => one.repo === repo)
    ?.pulls.find((one) => one.number === number);
  const busy = runs.some((run) => isTrainLive(run) && run.repo === repo);
  if (!pull || busy) {
    return (
      <Frame {...shown} actions={read}>
        {children}
      </Frame>
    );
  }
  return (
    <Merge shown={shown} train={train} repo={repo} pull={pull} read={read} onDone={onDone}>
      {children}
    </Merge>
  );
}

/** Hold to merge: offered under the same rule as the train takes a pull request by itself. */
function Merge({
  shown,
  train,
  repo,
  pull,
  read,
  onDone,
  children,
}: {
  shown: Shown;
  train: TrainApi;
  repo: string;
  pull: TrainCandidate;
  read: ReactNode;
  onDone: () => void;
  children: ReactNode;
}) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const reasonText = useReasonText();
  const list = useListText();
  const qc = useQueryClient();
  const hold = useDiscussionStore((s) => s.settings.holdToMerge);
  const held = useHolds([pull]).get(pull.number);
  const request = { repo, projectId: shown.card.issue.project_id, cars: [{ number: pull.number, issueId: pull.cards[0]!.id }] };
  const prepared = useQuery({
    queryKey: ["plan-train", request],
    queryFn: () => train.plan(request),
    enabled: held === null,
    // Merged as shown: read again each time the card comes up.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const start = useMutation({
    mutationFn: (plan: TrainPlan) => train.start(plan),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: RUNS_KEY });
      onDone();
    },
    onError: () => void prepared.refetch(),
  });
  const plan = prepared.data;
  const reason = plan?.cars[0]?.reason;
  const ready = !!plan && !plan.refusal && !reason && !prepared.isFetching;

  return (
    <Frame
      {...shown}
      actions={
        <>
          {held === null && (
            <HoldButton size="sm" hold={hold} disabled={!ready || start.isPending} onConfirm={() => plan && start.mutate(plan)}>
              {t(($) => (hold ? $.deck.hold_merge : $.deck.merge))}
            </HoldButton>
          )}
          {read}
        </>
      }
    >
      {children}
      {held === undefined || prepared.isFetching ? <p>{tPlan(($) => $.train.planning)}</p> : null}
      {held && <p>{held}</p>}
      {ready && <p>{t(($) => $.deck.merges_into, { target: plan.target, checks: list(plan.checks), count: plan.checks.length })}</p>}
      {plan?.refusal && <Refusal refusal={plan.refusal} />}
      {reason && <p className="text-warning">{reasonText(reason, plan!.target)}</p>}
      {prepared.isError && (
        <p role="alert" className="text-destructive">
          {tPlan(($) => $.train.plan_failed)} {prepared.error.message}
        </p>
      )}
      {start.isError && (
        <p role="alert" className="text-destructive">
          {tPlan(($) => $.train.start_failed)} {start.error.message}
        </p>
      )}
    </Frame>
  );
}

function Approve({ card, plan, title, onDone }: DeckCardProps) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const list = useListText();
  const agentName = useAgentName();
  const openCard = useOpenCard();
  const [asking, setAsking] = useState(false);
  const agentId = specAgent(plan.workflowOf(card.issue), card.issue.status);
  const agent = agentId ? { id: agentId, name: agentName(agentId) } : null;
  const blockers = openBlockers(card.issue).map((b) => b.identifier);
  return (
    <Frame
      card={card}
      title={title}
      icon={FileText}
      tone="warning"
      kind={t(($) => $.deck.kind.approve)}
      actions={
        <>
          {agent && (
            <Button size="sm" onClick={() => setAsking(true)}>
              {tPlan(($) => $.you.button_approve)}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => openCard(card.issue)}>
            <FileText />
            {t(($) => $.deck.read_spec)}
          </Button>
          {asking && agent && <ApproveDialog issue={card.issue} agent={agent} onSent={onDone} onClose={() => setAsking(false)} />}
        </>
      }
    >
      {blockers.length > 0
        ? tPlan(($) => $.you.approve_held, { cards: list(blockers) })
        : agent
          ? tPlan(($) => $.you.approve_ready, { agent: agent.name })
          : null}
    </Frame>
  );
}

function Open({ card, title }: DeckCardProps) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const clock = useClock();
  const openCard = useOpenCard();
  const stopped = card.ask === "unblock";
  return (
    <Frame
      card={card}
      title={title}
      icon={CircleUser}
      tone="warning"
      kind={t(($) => (stopped ? $.deck.kind.unblock : $.deck.kind.work))}
      actions={
        <Button size="sm" onClick={() => openCard(card.issue)}>
          {t(($) => $.deck.open)}
        </Button>
      }
    >
      {tPlan(($) => (stopped ? $.you.unblock_hint : $.you.work_hint), { time: clock(card.issue.last_activity_at ?? card.issue.updated_at) })}
    </Frame>
  );
}
