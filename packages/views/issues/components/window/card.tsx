"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { collectDeliverableFiles } from "@multica/core/attachments/deliverables";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { PlanCard } from "@multica/core/projects/plan";
import type { AgentTask, Issue } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { CardControl } from "../../../common/card-control";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";
import { useDurationFormat } from "../../../common/duration";
import { usePlanHost } from "../../../projects/components/plan/plan-host";
import { useIssuePeekActions } from "../../surface/peek-context";
import { DeliverableThumbnail } from "../deliverables/deliverable-thumbnail";
import { useWindowBoard } from "./board-context";
import { latestPicture, runningTask, runStart, waitStart } from "./facts";
import { inSight } from "./in-sight";
import { CardMerge } from "./merge-action";
import { useOnScreen } from "./use-on-screen";

/** The amber edge of a card that waits for the person. Never give the card a
 *  position: it would paint over the link behind it, and a click would do nothing. */
export function windowCardClass(card: PlanCard | undefined): string {
  return cn(card?.ask && "border-warning/60 group-hover/card:border-warning/80");
}

function RunningClock({ task }: { task: AgentTask }) {
  const { formatSince } = useDurationFormat();
  const { t } = useT("tasks");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const time = formatSince(runStart(task), now);
  return (
    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
      <span className="sr-only">{t(($) => $.board.running_since, { time })}</span>
      <span aria-hidden>{time}</span>
    </span>
  );
}

export function WindowCardClock({ issue }: { issue: Issue }) {
  const { formatDuration } = useDurationFormat();
  const { t } = useT("tasks");
  const board = useWindowBoard();
  if (!board) return null;
  const task = runningTask(board.plan.tasksByIssue.get(issue.id));
  if (task) return <RunningClock task={task} />;
  if (!board.cardById.get(issue.id)?.ask) return null;
  const time = formatDuration(Math.max(0, board.plan.now - waitStart(issue)));
  return (
    <span className="shrink-0 text-caption tabular-nums text-warning">
      <span className="sr-only">{t(($) => $.board.waiting_since, { time })}</span>
      <span aria-hidden>{time}</span>
    </span>
  );
}

/** The newest picture among a card's files. */
export function WindowCardPicture({ issue }: { issue: Issue }) {
  const board = useWindowBoard();
  const { ref, onScreen } = useOnScreen();
  const { data: timeline } = useQuery({ ...issueTimelineOptions(issue.id), ...inSight(onScreen) });
  if (!board) return null;
  const picture = latestPicture(collectDeliverableFiles(timeline ?? []).map((file) => file.latest));
  return (
    <>
      <span ref={ref} aria-hidden className="absolute top-0 h-px w-px" />
      {picture && (
        <DeliverableThumbnail
          attachment={picture}
          showTypeLabel={false}
          className="mt-2 h-18 w-full rounded-md object-cover"
        />
      )}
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
    <CardControl className="relative z-10 -my-1 flex shrink-0 has-[p]:my-0 has-[p]:basis-full">
      <span ref={ref} aria-hidden />
      {train && openReview && seen && candidate && repo ? (
        <CardMerge
          train={train}
          target={{ repo, pull: candidate, projectId: issue.project_id ?? null }}
          visible={onScreen}
          onReview={onReview}
        />
      ) : (
        <Button variant="ghost" size="xs" className="text-warning" onClick={() => (review ? openReview(issue.id) : open())}>
          {label}
        </Button>
      )}
    </CardControl>
  );
}
