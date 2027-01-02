"use client";

/** The review of the task's pull request: its guide, its checks and its merge. */

import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { issuePullRequestsOptions, issuePullRequestSummariesOptions, pullRequestDiffOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { readChoices } from "@multica/core/issues/choices";
import { readingOrder, refusedCriteria, sharedFiles, type ReadingReason } from "@multica/core/issues/file-order";
import { countHeld } from "@multica/core/issues/proofs";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { GitHubPullRequest, Issue, TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { ArrowRight, Check, CircleHelp, ExternalLink, FileCode, GitPullRequest, Lightbulb, ListChecks, ShieldCheck, TriangleAlert, X } from "@multica/ui/icons";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { ReadonlyContent } from "../../editor";
import { FactorySelect } from "../../factory/select";
import { useT } from "../../i18n";
import { ProofPictures, useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { AppLink, useNavigation } from "../../navigation";
import { useIssueCode } from "../../platform";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { usePlan } from "../../projects/components/plan/use-plan";
import { checkState, hasConflicts } from "../../review-queue/queue-model";
import { MergeButton } from "../../review-queue/merge-button";
import { useTrainMerge } from "../../review-queue/use-train-merge";
import { shownPull } from "./changes-view";
import { useSeverityWords } from "../automations/words";
import { ViewBox, ViewEmpty, ViewFailed, ViewLine, ViewLoading, ViewPage } from "./shell";
import type { TaskViewProps } from "./types";

const NO_TIMELINE: TimelineEntry[] = [];
const LINK = "rounded-xs underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
/** A bound on the pages of files read for the guide. */
const MAX_PAGES = 10;

export function ReviewView(props: TaskViewProps) {
  const { t } = useT("factory");
  const { issue } = props;
  const timeline = useQuery(issueTimelineOptions(issue.id));
  const pulls = useQuery(issuePullRequestsOptions(issue.id));
  const [chosen, setChosen] = useState<string | null>(null);

  if (timeline.isPending || pulls.isPending) return <ViewLoading />;
  if (timeline.isError || pulls.isError) {
    return (
      <ViewFailed
        onRetry={() => {
          void timeline.refetch();
          void pulls.refetch();
        }}
      />
    );
  }
  const all = pulls.data.pull_requests;
  const pull = all.find((pr) => pr.id === chosen) ?? shownPull(all);
  if (!pull) {
    return (
      <ViewEmpty
        icon={GitPullRequest}
        title={t(($) => $.view.review.none)}
        hint={t(($) => $.view.review.none_hint)}
        action={
          <Button variant="outline" size="xs" onClick={props.onOpenSheet}>
            {t(($) => $.view.open_sheet)}
          </Button>
        }
      />
    );
  }
  return (
    <Review key={pull.id} {...props} pull={pull} timeline={timeline.data ?? NO_TIMELINE}>
      {all.length > 1 && (
        <FactorySelect
          className="w-full max-w-96"
          label={t(($) => $.view.review.which)}
          value={pull.id}
          onChange={setChosen}
          options={all.map((pr) => ({ value: pr.id, label: `#${pr.number} · ${pr.title}` }))}
        />
      )}
    </Review>
  );
}

function Review({
  issue,
  readOnly,
  pull,
  timeline,
  children,
}: TaskViewProps & { pull: GitHubPullRequest; timeline: readonly TimelineEntry[]; children: React.ReactNode }) {
  const { t } = useT("factory");
  const { t: workbench } = useT("workbench");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { getAgentName } = useActorName();
  const words = usePlanStore((s) => s.settings.choiceWords);
  const criteria = useCardCriteria(issue, timeline);
  const choices = useMemo(() => readChoices(timeline, words), [timeline, words]);
  const comment = (id: string) => `${paths.issueDetail(issueRouteRef(issue))}#comment-${id}`;
  const held = countHeld(criteria.rows);
  const judged = criteria.rows.some((row) => row.verdict);
  const pictured = criteria.rows.some((row) => row.proof?.files.length);
  const severity = issue.autopilot_origin?.severity;
  const severityWords = useSeverityWords();
  const ended = pull.state === "merged" || pull.state === "closed";

  return (
    <ViewPage title={t(($) => $.view.review.title)} lead={t(($) => $.view.review.lead)}>
      {children}
      {issue.autopilot_origin && (
        // A task an automation opened: its request is what was found.
        <ViewBox
          icon={ShieldCheck}
          title={t(($) => $.view.review.found)}
          aside={severity ? severityWords(severity) : undefined}
          tone={severity === "critical" || severity === "high" ? "warning" : "muted"}
        >
          <div className="text-label">
            <ReadonlyContent content={issue.description ?? ""} />
          </div>
          {issue.autopilot_origin.autopilot_title && (
            <p className="text-caption text-muted-foreground">
              {t(($) => $.view.review.found_by, { name: issue.autopilot_origin!.autopilot_title })}
            </p>
          )}
        </ViewBox>
      )}
      <ViewBox
        icon={Lightbulb}
        title={t(($) => $.view.review.what)}
        aside={ended ? t(($) => $.view.review.state[pull.state as "merged" | "closed"]) : undefined}
      >
        <p className="text-label">
          <a href={pull.html_url} target="_blank" rel="noreferrer noopener" className={LINK}>
            #{pull.number}
          </a>{" "}
          {pull.title}
        </p>
        {pictured ? <ProofPictures rows={criteria.rows} /> : <p className="text-label text-muted-foreground">{t(($) => $.view.review.no_summary)}</p>}
      </ViewBox>

      <div className="grid items-start gap-3 @2xl/view:grid-cols-2">
        <ViewBox
          icon={ListChecks}
          title={t(($) => $.view.criteria.box)}
          aside={judged ? t(($) => $.view.review.held, { held, total: criteria.rows.length }) : criteria.rows.length || undefined}
          tone={judged && held === criteria.rows.length ? "success" : judged ? "warning" : "muted"}
        >
          {criteria.unread.some((u) => u.what === "verdict") && <p className="text-label text-warning">{workbench(($) => $.guide.unreadable)}</p>}
          {criteria.rows.length === 0 ? (
            <p className="text-label text-muted-foreground">{workbench(($) => $.guide.no_criteria)}</p>
          ) : held === criteria.rows.length ? (
            <ViewLine icon={Check} tone="success">
              {criteria.rows.every((row) => row.proof) ? t(($) => $.view.review.all_held_proved) : t(($) => $.view.review.all_held)}
            </ViewLine>
          ) : (
            // What is left to look at; the held ones are counted above.
            criteria.rows.filter((row) => row.verdict?.value !== "held").map((row) => (
              <ViewLine key={row.id} icon={row.verdict ? X : CircleHelp} tone={row.verdict ? "warning" : "muted"}>
                <span className="mr-1.5 font-mono text-caption text-muted-foreground">{row.id}</span>
                {row.text}
              </ViewLine>
            ))
          )}
        </ViewBox>
        <ViewBox icon={CircleHelp} title={t(($) => $.view.review.decided)}>
          {choices ? (
            <>
              <div className="text-label">
                <ReadonlyContent content={choices.text} />
              </div>
              <AppLink href={comment(choices.commentId)} className={`${LINK} self-start text-caption text-muted-foreground`}>
                {workbench(($) => $.guide.said_by, { agent: getAgentName(choices.by) })}
              </AppLink>
            </>
          ) : (
            <p className="text-label text-muted-foreground">{t(($) => $.view.review.none_declared)}</p>
          )}
        </ViewBox>
      </div>

      <Files issue={issue} pull={pull} criteria={criteria} timeline={timeline} />
      <Checks issue={issue} pull={pull} readOnly={readOnly} onComments={() => push(paths.issueDetail(issueRouteRef(issue)))} />
    </ViewPage>
  );
}

function Files({
  issue,
  pull,
  criteria,
  timeline,
}: {
  issue: Issue;
  pull: GitHubPullRequest;
  criteria: ReturnType<typeof useCardCriteria>;
  timeline: readonly TimelineEntry[];
}) {
  const { t } = useT("factory");
  const { t: workbench } = useT("workbench");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const headSha = pull.diff_head_sha ?? "";
  const readable = !!headSha && (pull.provider ?? "github") === "github";
  const query = useInfiniteQuery(pullRequestDiffOptions(wsId, issue.id, readable ? pull.id : "", headSha));
  const pages = query.data?.pages.length ?? 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !query.isError && pages < MAX_PAGES) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, pages, query.isError]);

  // Files other open pull requests change too: only where the app can read them.
  const { readOpenPulls } = usePlanHost();
  const repo = `${pull.repo_owner}/${pull.repo_name}`;
  const { data: summaries } = useQuery({ ...issuePullRequestSummariesOptions(wsId), enabled: !!readOpenPulls });
  const others = [
    ...new Set(
      Object.values(summaries ?? {})
        .flat()
        .filter((pr) => `${pr.repo_owner}/${pr.repo_name}` === repo && pr.number !== pull.number && pr.state === "open")
        .map((pr) => pr.number),
    ),
  ].sort((a, b) => a - b);
  const { data: read } = useQuery({
    queryKey: ["task-view", "open-pulls", repo, others],
    queryFn: () => readOpenPulls!(repo, others),
    enabled: !!readOpenPulls && others.length > 0,
    staleTime: 60_000,
  });

  const files = (query.data?.pages.flatMap((page) => page.files) ?? []).map((file) => ({
    path: file.filename,
    status: file.status === "removed" ? "D" : "M",
    additions: file.additions,
    deletions: file.deletions,
    signature: headSha,
  }));
  const lines = readingOrder(files, { viewed: {}, refused: refusedCriteria(criteria, timeline), shared: sharedFiles(read ?? []) });
  const { open } = useIssueCode();
  const reason = (r: ReadingReason) => {
    if (r.kind === "refused") return workbench(($) => $.guide.reason.refused, { ids: r.ids.join(", ") });
    if (r.kind === "shared") return workbench(($) => $.guide.reason.shared, { numbers: r.numbers.map((n) => `#${n}`).join(", ") });
    return workbench(($) => $.guide.reason[r.kind]);
  };
  const total = pull.changed_files ?? files.length;

  return (
    <ViewBox
      icon={FileCode}
      title={workbench(($) => $.guide.order)}
      aside={total ? `${t(($) => $.view.changes.files, { count: total })}, +${pull.additions ?? 0} −${pull.deletions ?? 0}` : undefined}
    >
      {!readable ? (
        <p className="text-label text-muted-foreground">{t(($) => $.view.changes.no_diff)}</p>
      ) : query.isPending ? (
        <p role="status" className="text-label text-muted-foreground">{issues(($) => $.pr_diff.loading)}</p>
      ) : query.isError ? (
        <p role="alert" className="flex items-center gap-2 text-label text-muted-foreground">
          {issues(($) => $.pr_diff.failed)}
          <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
            {t(($) => $.view.retry)}
          </Button>
        </p>
      ) : (
        lines.map(({ file, reason: why }) => (
          <ViewLine key={file.path} icon={ArrowRight} note={reason(why)} tone={why.kind === "refused" || why.kind === "shared" ? "warning" : "muted"}>
            <code className="font-mono text-caption break-all" dir="ltr">
              {file.path}
            </code>
          </ViewLine>
        ))
      )}
      {open && (
        <Button variant="outline" size="xs" className="self-start" onClick={() => open(issue.id, pull)}>
          {t(($) => $.view.review.open_full)}
        </Button>
      )}
    </ViewBox>
  );
}

function Checks({ issue, pull, readOnly, onComments }: { issue: Issue; pull: GitHubPullRequest; readOnly: boolean; onComments: () => void }) {
  const { t } = useT("factory");
  const { t: review } = useT("review");
  const { state, passed, failed, total } = checkState(pull);
  const conflicts = hasConflicts(pull);
  const mergeable = String(pull.mergeable ?? "").toLowerCase() === "mergeable";
  const open = pull.state === "open" || pull.state === "draft";
  const { train } = usePlanHost();
  const aside = state === "passed" ? t(($) => $.view.review.passing) : state === "failed" ? t(($) => $.view.review.failing) : undefined;

  return (
    <ViewBox icon={ShieldCheck} title={t(($) => $.view.review.checks)} aside={aside} tone={state === "passed" ? "success" : "warning"}>
      <ViewLine
        icon={state === "passed" ? Check : state === "failed" ? X : CircleHelp}
        tone={state === "passed" ? "success" : state === "failed" ? "warning" : "muted"}
        note={state === "failed" ? pull.failed_check_names?.join(", ") || undefined : undefined}
      >
        {state === "passed"
          ? review(($) => $.queue.checks_passed, { count: total })
          : state === "failed"
            ? review(($) => $.queue.checks_failed, { count: failed })
            : state === "running"
              ? review(($) => $.queue.checks_running, { passed, total })
              : t(($) => $.view.review.no_checks)}
      </ViewLine>
      {open && (
        <ViewLine
          icon={conflicts ? TriangleAlert : mergeable ? Check : CircleHelp}
          tone={conflicts ? "warning" : mergeable ? "success" : "muted"}
        >
          {conflicts ? t(($) => $.view.review.conflicts) : mergeable ? t(($) => $.view.review.no_conflicts) : t(($) => $.view.review.conflicts_unknown)}
        </ViewLine>
      )}
      {open && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-2">
          {train && (pull.provider ?? "github") === "github" ? (
            <Merge issue={issue} pull={pull} />
          ) : (
            <>
              <p className="min-w-0 flex-1 text-caption text-muted-foreground">{t(($) => $.view.review.merge_outside)}</p>
              <a className={buttonVariants({ variant: "outline", size: "xs" })} href={pull.html_url} target="_blank" rel="noreferrer noopener">
                {t(($) => $.view.review.open_pull)}
                <ExternalLink />
              </a>
            </>
          )}
          <Button variant="ghost" size="xs" onClick={onComments}>
            {t(($) => $.view.review.send_back)}
          </Button>
        </div>
      )}
    </ViewBox>
  );
}

/** The merge of the review queue, which only the desktop app can run. */
function Merge({ issue, pull }: { issue: Issue; pull: GitHubPullRequest }) {
  const plan = usePlan(useWorkspaceId());
  const { train } = usePlanHost();
  const merge = useTrainMerge({
    plan,
    train,
    repo: `${pull.repo_owner}/${pull.repo_name}`,
    number: pull.number,
    projectId: issue.project_id,
    onMerged: () => {},
  });
  return (
    <>
      {merge.note && <span className="min-w-0 flex-1 text-caption text-muted-foreground">{merge.note}</span>}
      <MergeButton merge={merge} />
    </>
  );
}
