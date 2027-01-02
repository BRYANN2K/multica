"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@multica/ui/components/ui/alert-dialog";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { ArrowDown, ArrowUp, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { api } from "@multica/core/api";
import { specAgent, type PlanCard } from "@multica/core/projects/plan";
import { usePlanStore } from "@multica/core/projects/plan-store";
import {
  TRAIN_FILE,
  isForNextTrain,
  isTrainLive,
  trainCandidates,
  type TrainApi,
  type TrainCandidate,
  type TrainCandidates,
  type TrainReason,
  type TrainRefusal,
  type TrainRun,
  type TrainRunCar,
} from "@multica/core/projects/train";
import type { Issue } from "@multica/core/types";
import { useT } from "../../../i18n";
import { CopyLine } from "../../../issues/components/criteria/copy-line";
import { useCriteriaStands } from "../../../issues/components/criteria/use-criteria-stands";
import { agentMention, useStarterName, wokenBy } from "./plan-actions";
import { usePlanHost } from "./plan-host";
import { useAgentName, useListText } from "./plan-text";
import type { Plan } from "./use-plan";

export const RUNS_KEY = ["plan-trains"] as const;
const short = (sha: string) => sha.slice(0, 7);

export function useTrainRuns(train: TrainApi | undefined): readonly TrainRun[] {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: RUNS_KEY, queryFn: () => train!.list(), enabled: !!train, staleTime: Infinity });
  useEffect(() => train?.onChange((runs) => qc.setQueryData(RUNS_KEY, runs)), [train, qc]);
  return data ?? [];
}

export function useReasonText(): (reason: TrainReason, target: string) => string {
  const { t } = useT("plan");
  const list = useListText();
  return (reason, target) => {
    switch (reason.kind) {
      case "conflict":
        return reason.with === null
          ? t(($) => $.train.reason.conflict_target, { files: list(reason.files), target })
          : t(($) => $.train.reason.conflict, { files: list(reason.files), number: reason.with });
      case "checks_failed":
        return t(($) => $.train.reason.checks_failed, { checks: list(reason.checks) });
      case "holds":
      case "behind":
        return t(($) => $.train.reason[reason.kind], { number: reason.number });
      case "other_target":
        return t(($) => $.train.reason.other_target, { branch: reason.branch });
      case "refused":
        return t(($) => $.train.reason.refused, { message: reason.message });
      default:
        return t(($) => $.train.reason[reason.kind]);
    }
  };
}

function useProjectTrains(cards: readonly PlanCard[], plan: Plan) {
  const { train } = usePlanHost();
  const runs = useTrainRuns(train);
  const { pullsByIssue, workflowOf } = plan;
  const candidates = useMemo(() => trainCandidates(cards, pullsByIssue, workflowOf), [cards, pullsByIssue, workflowOf]);
  const projectId = cards[0]?.issue.project_id ?? null;
  return { train, projectId, candidates, runs };
}

/** Opens the preparation of a train. Nothing where the app cannot run one, or while one runs. */
export function PrepareTrain({ cards, plan }: { cards: readonly PlanCard[]; plan: Plan }) {
  const { t } = useT("plan");
  const { train, projectId, candidates, runs } = useProjectTrains(cards, plan);
  const [preparing, setPreparing] = useState(false);
  const busy = runs.some((run) => isTrainLive(run) && candidates.some(({ repo }) => repo === run.repo));
  if (!train || busy || !candidates.some(({ pulls }) => pulls.some(({ inReview }) => inReview))) return null;
  return (
    <>
      <Button size="xs" variant="outline" className="ml-auto shrink-0 self-center" onClick={() => setPreparing(true)}>
        {t(($) => $.train.open)}
      </Button>
      {preparing && <TrainDialog train={train} projectId={projectId} candidates={candidates} onClose={() => setPreparing(false)} />}
    </>
  );
}

/** The trains of a project, until they are put away. */
export function ProjectTrains({ cards, plan }: { cards: readonly PlanCard[]; plan: Plan }) {
  const { train, projectId, runs } = useProjectTrains(cards, plan);
  const hidden = usePlanStore((s) => s.hiddenTrains);
  if (!train) return null;
  return runs
    .filter((run) => run.projectId === projectId && !hidden.includes(run.id))
    .map((run) => <TrainStrip key={run.id} run={run} train={train} cards={cards} plan={plan} />);
}

function TrainStrip({ run, train, cards, plan }: { run: TrainRun; train: TrainApi; cards: readonly PlanCard[]; plan: Plan }) {
  const { t } = useT("plan");
  const reasonText = useReasonText();
  const hide = usePlanStore((s) => s.hideTrain);
  const stop = useMutation({ mutationFn: () => train.stop(run.id) });
  const live = isTrainLive(run);
  const merged = run.cars.filter(({ state }) => state === "merged").length;
  return (
    <section data-testid="plan-train" aria-label={t(($) => $.train.run_title, { target: run.target })} className="border-b bg-muted/30">
      <div className="flex items-center gap-3 px-4 pt-3">
        <p className="min-w-0 flex-1 text-body">
          <span className="font-semibold">{t(($) => $.train.run_title, { target: run.target })}</span>{" "}
          <span role="status" className="text-muted-foreground tabular-nums">
            {t(($) => $.train.phase[run.phase])}, {t(($) => $.train.merged_of, { merged, total: run.cars.length })}
          </span>
        </p>
        {live ? (
          <Button size="sm" variant="outline" title={t(($) => $.train.stop_hint)} disabled={run.phase === "stopping" || stop.isPending} onClick={() => stop.mutate()}>
            {t(($) => $.train.stop)}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => hide(run.id)}>
            {t(($) => $.train.hide)}
          </Button>
        )}
      </div>
      {run.error && live && (
        <p role="alert" className="px-4 pt-1 text-caption text-warning">
          {t(($) => $.train.trouble, { message: run.error })}
        </p>
      )}
      <ol className="px-4 pt-1 pb-3">
        {run.cars.map((car) => {
          const issue = cards.find((card) => card.issue.id === car.issueId)?.issue;
          const canReturn = issue && (car.reason?.kind === "conflict" || car.reason?.kind === "checks_failed");
          return (
            <CarLine
              key={car.number}
              number={car.number}
              title={car.title}
              aside={
                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    car.state === "merged" ? "text-success" : car.state === "out" ? "text-warning" : "text-muted-foreground",
                  )}
                >
                  {t(($) => $.train.state[car.state], { done: car.checksDone, total: run.checks.length })}
                </span>
              }
              action={canReturn ? <SendBack car={car} issue={issue} run={run} plan={plan} /> : null}
            >
              {car.reason && <span className="text-warning">{reasonText(car.reason, run.target)}</span>}
            </CarLine>
          );
        })}
      </ol>
    </section>
  );
}

function CarLine({ number, title, aside, action, children }: { number: number; title: string; aside?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <li data-train-car={number} className="flex items-start gap-3 py-1.5 text-body">
      <div className="min-w-0 flex-1">
        <p className="truncate" title={title}>
          <span className="tabular-nums text-muted-foreground">#{number}</span> {title}
        </p>
        <p className="text-caption text-muted-foreground">{children}</p>
      </div>
      {aside}
      {action}
    </li>
  );
}

/** Tells the card why its pull request left, and sends it where its workflow says. Nothing goes without the second click. */
function SendBack({ car, issue, run, plan }: { car: TrainRunCar; issue: Issue; run: TrainRun; plan: Plan }) {
  const { t } = useT("plan");
  const list = useListText();
  const agentName = useAgentName();
  const [asking, setAsking] = useState(false);
  const workflow = plan.workflowOf(issue);
  const back = workflow?.steps.find((step) => step.status_key === issue.status)?.back_status_key;
  const agentId = back ? null : specAgent(workflow, issue.status);
  const starter = useStarterName(plan);
  const starts = back ? starter(issue, back) : null;
  const { reason } = car;
  const about = { number: car.number, target: run.target };
  const text =
    reason?.kind === "conflict"
      ? reason.with === null
        ? t(($) => $.train.back.text_conflict_target, { ...about, files: list(reason.files) })
        : t(($) => $.train.back.text_conflict, { ...about, files: list(reason.files), other: reason.with })
      : reason?.kind === "checks_failed"
        ? t(($) => $.train.back.text_checks, { ...about, sha: short(car.built ?? car.head), checks: list(reason.checks) })
        : "";
  // A second click comes before the button is drawn disabled.
  const sending = useRef(false);
  const send = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      const mention = agentId ? `${agentMention({ id: agentId, name: agentName(agentId) })} ` : "";
      const content = mention + text;
      // Where the move starts somebody, the comment wakes nobody: one click, one
      // run. Where nothing else starts one, the comment does.
      const quiet = starts ? await wokenBy(issue, content) : undefined;
      // The same key if it is sent again after a lost answer: the comment is posted once.
      await api.createComment(issue.id, content, undefined, undefined, undefined, quiet, undefined, `train-back-${run.id}-${car.number}`);
      if (back) await api.updateIssue(issue.id, { status: back });
    },
    onSuccess: () => setAsking(false),
    onSettled: () => (sending.current = false),
  });
  if (send.isSuccess) return <span className="shrink-0 text-muted-foreground">{t(($) => $.train.sent_back)}</span>;
  return (
    <>
      <Button size="xs" variant="outline" onClick={() => setAsking(true)}>
        {t(($) => $.train.send_back)}
      </Button>
      <AlertDialog open={asking} onOpenChange={(open) => !send.isPending && setAsking(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(($) => $.train.back.title)}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(($) => (back ? $.train.back.lead : $.train.back.lead_comment), { card: `${issue.identifier} ${issue.title}` })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <blockquote data-testid="train-back-text" className="rounded-lg border bg-muted/40 px-3 py-2 text-body">
            {agentId && <span className="font-medium text-brand">@{agentName(agentId)} </span>}
            {text}
          </blockquote>
          {send.isError && (
            <p role="alert" className="text-caption text-destructive">
              {t(($) => $.train.back.failed)} {send.error instanceof Error ? send.error.message : null}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={send.isPending}>{t(($) => $.train.cancel)}</AlertDialogCancel>
            <Button
              disabled={send.isPending}
              onClick={() => {
                if (sending.current) return;
                sending.current = true;
                send.mutate();
              }}
            >
              {starts ? t(($) => $.train.send_back_starts, { agent: starts }) : t(($) => $.train.send_back)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The first ones by name, then how many more: the sentence stays one. */
const firstNames = (names: readonly string[]) => (names.length > 4 ? [...names.slice(0, 3), `+${names.length - 3}`] : names);

/** Why a pull request is not taken by itself, or null when nothing holds it. Undefined while it is read. */
export function useHolds(pulls: readonly TrainCandidate[]): ReadonlyMap<number, string | null | undefined> {
  const { t } = useT("plan");
  const list = useListText();
  const cards = [...new Set(pulls.filter(({ inReview }) => inReview).flatMap((pull) => pull.cards.map(({ id }) => id)))];
  const stands = useCriteriaStands(cards);
  const holdOf = (pull: TrainCandidate): string | null | undefined => {
    if (!pull.inReview) return t(($) => $.train.not_review);
    for (const { id } of pull.cards) {
      const stand = stands.get(id)!;
      if (stand === "loading") return undefined;
      if (stand === "failed") return t(($) => $.train.unread_checks);
      const { result, blocking } = stand;
      if (blocking.length > 0) return t(($) => $.train.blocked_by, { names: list(firstNames(blocking)) });
      if (!result) return t(($) => $.train.no_check);
      if (result.open.length > 0) return t(($) => $.train.not_held, { met: result.met, total: result.total, names: list(firstNames(result.open)) });
    }
    return null;
  };
  return new Map(pulls.map((pull) => [pull.number, holdOf(pull)]));
}

function TrainDialog({ train, projectId, candidates, onClose }: { train: TrainApi; projectId: string | null; candidates: readonly TrainCandidates[]; onClose: () => void }) {
  const { t } = useT("plan");
  const usual = candidates.find(({ pulls }) => pulls.some(({ inReview }) => inReview)) ?? candidates[0]!;
  const [repo, setRepo] = useState(usual.repo);
  const chosen = candidates.find((one) => one.repo === repo) ?? usual;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85%] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(($) => $.train.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.train.lead)}</DialogDescription>
        </DialogHeader>
        {candidates.length > 1 && (
          <Select items={candidates.map((one) => ({ value: one.repo, label: one.repo }))} value={chosen.repo} onValueChange={(next) => next && setRepo(next)}>
            <SelectTrigger aria-label={t(($) => $.train.repo)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((one) => (
                <SelectItem key={one.repo} value={one.repo}>
                  {one.repo}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <TrainForm key={chosen.repo} train={train} projectId={projectId} {...chosen} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function TrainForm({ train, projectId, repo, pulls, onClose }: TrainCandidates & { train: TrainApi; projectId: string | null; onClose: () => void }) {
  const { t } = useT("plan");
  const list = useListText();
  const reasonText = useReasonText();
  const qc = useQueryClient();
  const holds = useHolds(pulls);
  /** What the person chose. Until then, the approved ones whose criteria all hold, and those chosen on the phone. */
  const [picked, setPicked] = useState<number[] | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const reading = [...holds.values()].includes(undefined);
  const order = picked ?? pulls
      // Chosen on the phone, after its criteria were shown there.
      .filter(({ number, cards }) => holds.get(number) === null || cards.some((card) => isForNextTrain(card, number)))
      .map(({ number }) => number);
  const byNumber = new Map(pulls.map((pull) => [pull.number, pull]));
  const inTrain = order.flatMap((number) => byNumber.get(number) ?? []);
  const others = pulls.filter(({ number }) => !order.includes(number));

  const request = { repo, projectId, cars: inTrain.map(({ number, cards }) => ({ number, issueId: cards[0]!.id })) };
  const planOptions = queryOptions({
    queryKey: ["plan-train", request],
    queryFn: () => train.plan(request),
    enabled: !reading && inTrain.length > 0,
    // Shown to be approved: read again each time, and only when asked.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const shown = useQuery(planOptions);
  const start = useMutation({
    mutationFn: train.start,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: RUNS_KEY });
      onClose();
    },
    onError: () => void shown.refetch(),
  });
  const pick = (next: number[]) => {
    start.reset();
    setAsking(null);
    setPicked(next);
  };
  const move = (at: number, by: number) => {
    const next = [...order];
    [next[at], next[at + by]] = [next[at + by]!, next[at]!];
    pick(next);
  };

  const plan = inTrain.length > 0 ? shown.data : undefined;
  const current = plan && !shown.isPlaceholderData && !shown.isFetching;
  const going = plan?.cars.filter(({ reason }) => !reason) ?? [];
  const startError = start.error instanceof Error ? start.error.message : "";
  return (
    <>
      <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
        <ol data-testid="train-order" className="divide-y rounded-lg border empty:hidden">
          {inTrain.map(({ number, title }, i) => {
            const car = plan?.cars.find((one) => one.number === number);
            return (
              <li key={number} data-train-car={number} className="flex items-start gap-3 px-3 py-2 text-body">
                <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="break-words">
                    <span className="tabular-nums text-muted-foreground">#{number}</span> {title}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {car?.head && <code>{short(car.head)}</code>}
                    {car && car.joined.length > 0 && <span className="ml-2">{t(($) => $.train.joins, { files: list(car.joined) })}</span>}
                    {car?.reason && <span className="ml-2 text-warning">{reasonText(car.reason, plan!.target)}</span>}
                  </p>
                </div>
                <div className="flex shrink-0">
                  <IconButton size="icon-xs" label={t(($) => $.train.up, { number })} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp className="size-3.5" />
                  </IconButton>
                  <IconButton size="icon-xs" label={t(($) => $.train.down, { number })} disabled={i === inTrain.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown className="size-3.5" />
                  </IconButton>
                  <IconButton size="icon-xs" label={t(($) => $.train.remove, { number })} onClick={() => pick(order.filter((one) => one !== number))}>
                    <X className="size-3.5" />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ol>

        <div aria-live="polite" className="space-y-1 text-body text-muted-foreground">
          {plan?.refusal ? (
            <Refusal refusal={plan.refusal} />
          ) : plan ? (
            <>
              <p>{t(($) => $.train.target, { target: plan.target, sha: short(plan.targetSha) })}</p>
              {plan.squash && <p>{t(($) => $.train.squash, { target: plan.target })}</p>}
              <p>{t(($) => $.train.checks, { count: plan.checks.length, names: list(plan.checks) })}</p>
              <p>{t(($) => $.train.pushes)}</p>
            </>
          ) : null}
          {(reading || shown.isFetching) && <p>{t(($) => $.train.planning)}</p>}
        </div>
        {shown.isError && (
          <p role="alert" className="text-body text-destructive">
            {t(($) => $.train.plan_failed)} {shown.error.message}
          </p>
        )}
        {start.isError && (
          <p role="alert" className="text-body text-warning">
            {startError.endsWith("changed")
              ? t(($) => $.train.changed)
              : startError.endsWith("busy")
                ? t(($) => $.train.busy)
                : `${t(($) => $.train.start_failed)} ${startError}`}
          </p>
        )}

        {others.length > 0 && !reading && (
          <section className="space-y-1">
            <h3 className="text-body font-semibold">{t(($) => $.train.others)}</h3>
            <ul className="divide-y rounded-lg border">
              {others.map(({ number, title }) => {
                const hold = holds.get(number);
                return (
                  <li key={number} data-train-other={number} className="flex items-start gap-3 px-3 py-2 text-body">
                    <div className="min-w-0 flex-1">
                      <p className="break-words">
                        <span className="tabular-nums text-muted-foreground">#{number}</span> {title}
                      </p>
                      <p className="text-caption text-muted-foreground">
                        {hold} {asking === number && <span className="text-warning">{t(($) => $.train.add_ask)}</span>}
                      </p>
                    </div>
                    {asking === number ? (
                      <Button size="xs" onClick={() => pick([...order, number])}>
                        {t(($) => $.train.add_yes)}
                      </Button>
                    ) : (
                      <Button size="xs" variant="outline" onClick={() => (hold ? setAsking(number) : pick([...order, number]))}>
                        {t(($) => $.train.add)}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t(($) => $.train.cancel)}
        </Button>
        <Button disabled={!current || !!plan.refusal || going.length === 0 || start.isPending} onClick={() => start.mutate(plan!)}>
          {plan && !plan.refusal && going.length > 0
            ? t(($) => $.train.start, { count: going.length, target: plan.target })
            : t(($) => $.train.start_none)}
        </Button>
      </DialogFooter>
    </>
  );
}

export function Refusal({ refusal }: { refusal: TrainRefusal }) {
  const { t } = useT("plan");
  const file = TRAIN_FILE;
  const text = () => {
    switch (refusal.kind) {
      case "no_file":
      case "closed_branch":
      case "no_checks":
        return t(($) => $.train.refusal[refusal.kind], { branch: refusal.branch, file });
      case "default_branch":
      case "no_method":
        return t(($) => $.train.refusal[refusal.kind], { branch: refusal.branch });
      case "bad_file":
        return t(($) => $.train.refusal.bad_file, { message: refusal.message, file });
      case "no_target":
        return t(($) => $.train.refusal.no_target, { file });
      default:
        return t(($) => $.train.refusal[refusal.kind]);
    }
  };
  // An example the person completes: only the branch is known here.
  const example = refusal.kind === "no_file" ? `target = "${refusal.branch}"\njoin = ["CHANGELOG.md"]\nclosed = []\n` : null;
  return (
    <div role="alert" className="space-y-2">
      <p className="text-warning">{text()}</p>
      {example && (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2">
          <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-caption text-foreground">{example}</pre>
          <CopyLine text={example} />
        </div>
      )}
    </div>
  );
}
