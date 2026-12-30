"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { collectDeliverableFiles } from "@multica/core/attachments/deliverables";
import { useWorkspaceId } from "@multica/core/hooks";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { cardCriteria } from "@multica/core/issues/proofs";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { PlanCard } from "@multica/core/projects/plan";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { AgentTask, Issue } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { CardControl } from "../../../common/card-control";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";
import { formatDuration } from "../../../dashboard/utils";
import { usePlanHost } from "../../../projects/components/plan/plan-host";
import { useIssuePeekActions } from "../../surface/peek-context";
import { DeliverableThumbnail } from "../deliverables/deliverable-thumbnail";
import { IssueAgentActivityIndicator } from "../issue-agent-activity-indicator";
import { useTriggerText } from "../task-run-labels";
import { useWindowBoard } from "./board-context";
import { criteriaSegments, formatRunning, latestPicture, runningTask, runStart, SEGMENT_CLASS, waitStart } from "./facts";
import { CardMerge } from "./merge-action";
import { useOnScreen } from "./use-on-screen";

/** The amber edge of a card that waits for the person. */
export function windowCardClass(card: PlanCard | undefined): string {
  return cn("relative", card?.ask && "border-warning/40 group-hover/card:border-warning/60");
}

const CARD_STALE_MS = 5 * 60_000;
/** A card in sight reads its own history; what another page read is shown as is. */
const inSight = (onScreen: boolean) => ({ enabled: onScreen, staleTime: CARD_STALE_MS, refetchOnWindowFocus: false });

function RunningClock({ task }: { task: AgentTask }) {
  const { t } = useT("tasks");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const time = formatRunning(now - runStart(task));
  return (
    <>
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden">
        <span className="block h-full w-full animate-nav-progress-sweep bg-linear-to-r from-transparent via-success to-transparent [animation-duration:3.4s] motion-reduce:animate-none" />
      </span>
      <span className="shrink-0 text-caption tabular-nums text-success">
        <span className="sr-only">{t(($) => $.board.running_since, { time })}</span>
        <span aria-hidden>{time}</span>
      </span>
    </>
  );
}

export function WindowCardClock({ issue }: { issue: Issue }) {
  const { t } = useT("tasks");
  const board = useWindowBoard();
  if (!board) return null;
  const task = runningTask(board.plan.tasksByIssue.get(issue.id));
  if (task) return <RunningClock task={task} />;
  if (!board.cardById.get(issue.id)?.ask) return null;
  const minutes = Math.floor(Math.max(0, board.plan.now - waitStart(issue)) / 60_000);
  const time = formatDuration(minutes * 60, t(($) => $.board.less_than_minute));
  return (
    <span className="shrink-0 text-caption tabular-nums text-warning">
      <span className="sr-only">{t(($) => $.board.waiting_since, { time })}</span>
      <span aria-hidden>{time}</span>
    </span>
  );
}

function Segments({ criteria }: { criteria: NonNullable<ReturnType<typeof criteriaSegments>> }) {
  const { t } = useT("tasks");
  const { held, segments } = criteria;
  return (
    <div
      role="img"
      aria-label={t(($) => $.board.criteria, { held, total: segments.length })}
      className="flex items-center gap-2"
    >
      <span className="flex min-w-0 flex-1 gap-0.5">
        {segments.map((segment) => (
          <span key={segment.id} className={cn("h-1 flex-1 rounded-full", SEGMENT_CLASS[segment.state])} />
        ))}
      </span>
      <span className="text-caption tabular-nums text-muted-foreground">
        {held}/{segments.length}
      </span>
    </div>
  );
}

function Worker({ task }: { task: AgentTask }) {
  return <span className="min-w-0 truncate">{useTriggerText(task)}</span>;
}

/** Picture, criteria, the line that matters and who works on the card. */
export function WindowCardFacts({ issue }: { issue: Issue }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const board = useWindowBoard();
  const { ref, onScreen } = useOnScreen();
  const { data: detail } = useQuery({ ...issueDetailOptions(wsId, issue.id), ...inSight(onScreen) });
  const { data: timeline } = useQuery({ ...issueTimelineOptions(issue.id), ...inSight(onScreen) });
  const settings = usePlanStore((s) => s.settings);
  if (!board) return null;
  const criteria = criteriaSegments(
    timeline
      ? cardCriteria(detail?.description ?? issue.description ?? "", timeline, settings.verdictTable, settings.proofTable)
      : null,
  );
  const picture = latestPicture(
    collectDeliverableFiles(timeline ?? []).map((file) => file.latest),
  );
  const task = runningTask(board.plan.tasksByIssue.get(issue.id));
  const questionId = board.plan.questionByIssue.get(issue.id);
  const failed = criteria?.failed;
  const question =
    questionId === undefined
      ? null
      : (timeline?.find((e) => e.id === questionId)?.question?.questions[0]?.title ?? t(($) => $.board.question));
  return (
    <>
      {/* Its parent is the card: that is what has to be in sight. */}
      <span ref={ref} aria-hidden className="absolute top-0 h-px w-px" />
      <div className="mt-2 flex flex-col gap-2 empty:hidden">
      {picture && (
        <DeliverableThumbnail attachment={picture} showTypeLabel={false} className="h-18 w-full rounded-md object-cover" />
      )}
      {criteria && <Segments criteria={criteria} />}
      {failed ? (
        <p className="line-clamp-2 text-caption text-destructive">{failed.text ?? failed.id}</p>
      ) : (
        question && <p className="line-clamp-2 text-caption text-muted-foreground">{question}</p>
      )}
      <div className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground empty:hidden">
        <IssueAgentActivityIndicator className="relative z-10" issueId={issue.id} />
        {task && <Worker task={task} />}
      </div>
      </div>
    </>
  );
}

/** How the checks of a card's open pull request stand, when the app knows. */
export function WindowCardChecks({ issueId }: { issueId: string }) {
  const { t } = useT("tasks");
  const board = useWindowBoard();
  const { ref, onScreen } = useOnScreen();
  const open = board?.plan.pullsByIssue[issueId]?.find((p) => p.state === "open" || p.state === "draft");
  const { data } = useQuery({ ...issuePullRequestsOptions(issueId), ...inSight(onScreen && !!open) });
  const pull = open && data?.pull_requests.find((p) => p.id === open.id);
  if (!open) return null;
  if (!pull?.snapshot_available || !pull.checks_total) return <span ref={ref} aria-hidden />;
  if (pull.checks_failed) {
    return <span className="text-micro text-destructive">{t(($) => $.board.checks_failed, { count: pull.checks_failed })}</span>;
  }
  if (pull.checks_running) return <span className="text-micro text-muted-foreground">{t(($) => $.board.checks_running)}</span>;
  if (pull.checks_passed !== pull.checks_total) return null;
  return <span className="text-micro text-success">{t(($) => $.board.checks_ok)}</span>;
}

/** The one thing the person has to do on a card that waits for them. */
export function WindowCardAction({ issue }: { issue: Issue }) {
  const { t } = useT("tasks");
  const board = useWindowBoard();
  const { train, openReview } = usePlanHost();
  const { ref, onScreen } = useOnScreen();
  // Latched: once offered, a card keeps its button while it scrolls out.
  const [seen, setSeen] = useState(false);
  if (onScreen && !seen) setSeen(true);
  const peek = useIssuePeekActions();
  const { push } = useNavigation();
  const paths = useWorkspacePaths();
  const ask = board?.cardById.get(issue.id)?.ask;
  if (!board || !ask) return null;
  const open = () => (peek ? peek.open(issue.id) : push(paths.issueDetail(issueRouteRef(issue))));
  const pulls = (board.plan.pullsByIssue[issue.id] ?? []).filter((p) => p.state === "open" || p.state === "draft");
  const [pull] = pulls;
  const review = ask === "review" && pull && openReview;
  const onReview = () => (openReview ? openReview(issue.id) : open());
  const repo = pull && `${pull.repo_owner}/${pull.repo_name}`;
  // More than one open pull request: which one is merged is chosen on the review.
  const candidate =
    ask === "review" && pulls.length === 1 && pull?.provider === "github"
      ? board.candidates.find((c) => c.repo === repo)?.pulls.find((p) => p.number === pull.number)
      : undefined;
  const label =
    ask === "answer" || ask === "decide"
      ? t(($) => $.board.choose)
      : review
        ? t(($) => $.board.review)
        : ask === "review" || ask === "approve"
          ? t(($) => $.board.read)
          : t(($) => $.board.open);
  return (
    <CardControl className="relative z-10 mt-3 flex">
      <span ref={ref} aria-hidden />
      {train && openReview && seen && candidate && repo ? (
        <CardMerge
          train={train}
          target={{ repo, pull: candidate, projectId: issue.project_id ?? null }}
          visible={onScreen}
          onReview={onReview}
        />
      ) : (
        <Button size="sm" onClick={() => (review ? openReview(issue.id) : open())}>
          {label}
        </Button>
      )}
    </CardControl>
  );
}
