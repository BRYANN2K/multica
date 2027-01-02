"use client";

/** The review of the task's pull request: its guide, its checks and its merge. */

import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { issuePullRequestsOptions, issuePullRequestSummariesOptions, pullRequestDiffOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { readChoices } from "@multica/core/issues/choices";
import { readingOrder, refusedCriteria, sharedFiles, type ReadingReason } from "@multica/core/issues/file-order";
import { countHeld, type CardCriteria } from "@multica/core/issues/proofs";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { GitHubPullRequest, Issue, TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { ArrowRight, Check, CircleHelp, FileCode, GitPullRequest, Lightbulb, ListChecks, ShieldAlert, ShieldCheck, TriangleAlert, X } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { ReadonlyContent } from "../../editor";
import { FactorySelect } from "../../factory/select";
import { useLocale, useT } from "../../i18n";
import { picturesOf, ProofPictures, useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { isPlayed, useIssueCases, type ShownCase } from "../../issues/components/criteria/cases";
import { formatAutopilotTriggeredAt } from "../../issues/components/autopilot-description-block";
import { useNavigation } from "../../navigation";
import { useIssueCode } from "../../platform";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { checkState, hasConflicts } from "../../review-queue/queue-model";
import { TaskMerge } from "../../review-queue/task-merge";
import { shownPull } from "./changes-view";
import { useSeverityWords } from "../automations/words";
import { ViewBox, ViewEmpty, ViewFailed, ViewLine, ViewLoading, ViewPage } from "./shell";
import type { TaskViewProps } from "./types";

const NO_TIMELINE: TimelineEntry[] = [];
const LINK = "rounded-xs underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
/** A bound on the pages of files read for the guide. */
const MAX_PAGES = 10;
/** A finding mended in this many files or fewer names them. */
const NAMED_FILES = 3;
/** The metadata of a task that says in one sentence what changes for whoever uses the product. The server asks agents for it. */
const USER_CHANGE = "user_change";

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
  actionsElsewhere,
  onOpenSheet,
  pull,
  timeline,
  children,
}: TaskViewProps & { pull: GitHubPullRequest; timeline: readonly TimelineEntry[]; children: React.ReactNode }) {
  const { t } = useT("factory");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { getAgentName } = useActorName();
  const words = usePlanStore((s) => s.settings.choiceWords);
  const criteria = useCardCriteria(issue, timeline);
  const { cases } = useIssueCases(issue);
  const choices = useMemo(() => readChoices(timeline, words), [timeline, words]);
  const held = countHeld(criteria.rows);
  const judged = criteria.rows.some((row) => row.verdict);
  const pictures = picturesOf(criteria.rows);
  const ended = pull.state === "merged" || pull.state === "closed";
  const said = issue.metadata?.[USER_CHANGE];
  const change = typeof said === "string" ? said.trim() : "";
  const found = !!issue.autopilot_origin?.severity;
  const files = usePullFiles(issue, pull);
  // A change of a few files is named whole; more than that is read in order.
  const named = found && files.total > 0 && files.total <= NAMED_FILES && files.list.length === files.total;
  const settled = checkState(pull).state === "passed" && !hasConflicts(pull);
  const merges = !readOnly && !actionsElsewhere && !ended;

  const decided = choices && (
    <ViewBox
      icon={CircleHelp}
      title={getAgentName(choices.by) ? t(($) => $.view.review.decided_by, { agent: getAgentName(choices.by) }) : t(($) => $.view.review.decided)}
      aside={countChoices(choices.text)}
      tone="warning"
    >
      <div className="text-label">
        <ReadonlyContent content={choices.text} />
      </div>
    </ViewBox>
  );
  const changeBox = (change || !found) && (
    <ViewBox
      icon={Lightbulb}
      title={t(($) => $.view.review.what)}
      aside={ended ? t(($) => $.view.review.state[pull.state as "merged" | "closed"]) : undefined}
    >
      <p dir="auto" className="text-label">{change || pull.title}</p>
      {pictures > 0 && (
        <details className="text-label">
          <summary className="w-fit cursor-pointer rounded-xs text-caption text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t(($) => $.view.review.pictures, { count: pictures })}
          </summary>
          <div className="mt-2">
            <ProofPictures rows={criteria.rows} />
          </div>
        </details>
      )}
    </ViewBox>
  );

  return (
    <ViewPage title={t(($) => $.view.review.title)} lead={<Lead issue={issue} timeline={timeline} verified={judged && held === criteria.rows.length} />}>
      {children}
      {found && <Found issue={issue} onOpenSheet={onOpenSheet} />}
      {changeBox}

      <div className="grid items-start gap-3 @2xl/view:grid-cols-2 @2xl/view:[&>*:only-child]:col-span-2">
        {found && (
          <ViewBox
            icon={Check}
            title={t(($) => $.view.review.changed)}
            aside={files.total ? <Lines pull={pull} /> : undefined}
            tone="success"
          >
            <ViewLine
              icon={Check}
              note={
                named ? (
                  <code className="font-mono break-all" dir="ltr">{files.list.map((file) => file.path).join(", ")}</code>
                ) : files.total ? (
                  t(($) => $.view.review.files, { count: files.total })
                ) : undefined
              }
            >
              <span dir="auto">{pull.title}</span>
            </ViewLine>
          </ViewBox>
        )}
        <Criteria criteria={criteria} cases={cases} found={found} checked={found && settled} />
        {decided}
      </div>

      {!named && <Files issue={issue} pull={pull} criteria={criteria} timeline={timeline} files={files} />}
      {(!found || !settled || merges) && (
        <Checks issue={issue} pull={pull} base={files.query.data?.pages[0]?.base_ref} readOnly={readOnly || !!actionsElsewhere} onComments={() => push(paths.issueDetail(issueRouteRef(issue)))} />
      )}
    </ViewPage>
  );
}

/** How many choices a text lists; one when it is not a list. */
const countChoices = (text: string) => Math.max(1, text.split("\n").filter((line) => /^ {0,1}(?:[-*+]|\d+[.)])\s/.test(line)).length);

/** A finding handled from end to end by agents says so, and since when. Anything a person did takes it back. */
function Lead({ issue, timeline, verified }: { issue: Issue; timeline: readonly TimelineEntry[]; verified: boolean }) {
  const { t } = useT("factory");
  const locale = useLocale();
  const since = issue.autopilot_origin?.severity ? formatAutopilotTriggeredAt(issue.autopilot_origin.triggered_at, locale) : null;
  const alone = !!since && verified && issue.creator_type !== "member" && !timeline.some((entry) => entry.actor_type === "member");
  return <>{alone ? t(($) => $.view.review.lead_alone, { time: since }) : t(($) => $.view.review.lead)}</>;
}

/** The finding in its first lines; the task keeps the rest. */
function Found({ issue, onOpenSheet }: { issue: Issue; onOpenSheet: () => void }) {
  const { t } = useT("factory");
  const severityWords = useSeverityWords();
  const { severity = "", autopilot_title: name } = issue.autopilot_origin ?? {};
  const text = issue.description?.trim() ?? "";
  const first = text.split(/\n[ \t]*\n/)[0] ?? "";
  return (
    <ViewBox
      icon={ShieldAlert}
      title={t(($) => $.view.review.found)}
      aside={severityWords(severity)}
      tone={severity === "critical" || severity === "high" ? "warning" : "muted"}
    >
      {first && (
        <div className="line-clamp-2 text-label">
          <ReadonlyContent content={first} />
        </div>
      )}
      <p className="text-label text-muted-foreground">
        {name && `${t(($) => $.view.review.found_by, { name })} `}
        {t(($) => $.view.review.found_rule)}
        {text.length > first.length && (
          <button type="button" onClick={onOpenSheet} className={`${LINK} ml-1.5`}>
            {t(($) => $.view.review.found_more)}
          </button>
        )}
      </p>
    </ViewBox>
  );
}

const Lines = ({ pull }: { pull: GitHubPullRequest }) => <span dir="ltr">{`+${pull.additions ?? 0} −${pull.deletions ?? 0}`}</span>;

function Criteria({ criteria, cases, found, checked }: { criteria: CardCriteria; cases: ShownCase[]; found: boolean; /** Its checks pass and it can be merged. */ checked: boolean }) {
  const { t } = useT("factory");
  const { t: workbench } = useT("workbench");
  const { rows, unread } = criteria;
  const unreadable = unread.some((u) => u.what === "verdict");
  const played = cases.filter(isPlayed);
  const broke = played.filter((c) => c.state === "broke");
  if (rows.length === 0 && !unreadable && played.length === 0 && !checked) return null;
  const held = countHeld(rows);
  const all = held === rows.length;
  const judged = rows.some((row) => row.verdict);
  // On a finding its checks are one of the lines counted.
  const checks = found && checked ? 1 : 0;
  return (
    <ViewBox
      icon={found ? ShieldCheck : ListChecks}
      title={found ? t(($) => $.view.review.verified) : t(($) => $.view.criteria.box)}
      aside={rows.length === 0 ? undefined : judged ? t(($) => $.view.review.held, { held: held + checks, total: rows.length + checks }) : rows.length}
      tone={judged && all ? "success" : judged ? "warning" : "muted"}
    >
      {unreadable && <p className="text-label text-warning">{workbench(($) => $.guide.unreadable)}</p>}
      {rows.length > 0 && all && !found && (
        <ViewLine icon={Check}>{rows.every((row) => row.proof) ? t(($) => $.view.review.all_held_proved) : t(($) => $.view.review.all_held)}</ViewLine>
      )}
      {(all && !found ? [] : rows.filter((row) => found || row.verdict?.value !== "held")).map((row) => (
        // What is left to look at; the held ones are counted above.
        <ViewLine
          key={row.id}
          icon={row.verdict?.value === "held" ? Check : row.verdict ? X : CircleHelp}
          tone={row.verdict && row.verdict.value !== "held" ? "warning" : "muted"}
        >
          {!found && <span className="mr-1.5 font-mono text-caption text-muted-foreground">{row.id}</span>}
          {row.text}
        </ViewLine>
      ))}
      {played.length > 0 && <ViewLine icon={Check}>{t(($) => $.view.review.cases, { count: played.length })}</ViewLine>}
      {broke.map((c) => (
        <ViewLine key={c.id} icon={X} tone="warning" note={c.note || undefined} badge={c.blocking ? t(($) => $.view.cases.blocks) : undefined}>
          <span dir="auto">{c.criterion}</span>
        </ViewLine>
      ))}
      {checked && <ViewLine icon={Check}>{t(($) => $.view.review.checks_ok)}</ViewLine>}
    </ViewBox>
  );
}

/** The files of the pull request, read page after page, and whether they can be read here. */
function usePullFiles(issue: Issue, pull: GitHubPullRequest) {
  const wsId = useWorkspaceId();
  const headSha = pull.diff_head_sha ?? "";
  const readable = !!headSha && (pull.provider ?? "github") === "github";
  const query = useInfiniteQuery(pullRequestDiffOptions(wsId, issue.id, readable ? pull.id : "", headSha));
  const pages = query.data?.pages.length ?? 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !query.isError && pages < MAX_PAGES) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, pages, query.isError]);
  const list = (query.data?.pages.flatMap((page) => page.files) ?? []).map((file) => ({
    path: file.filename,
    status: file.status === "removed" ? "D" : "M",
    additions: file.additions,
    deletions: file.deletions,
    signature: headSha,
  }));
  return { list, readable, query, total: pull.changed_files ?? list.length };
}

function Files({
  issue,
  pull,
  criteria,
  timeline,
  files: { list, readable, query, total },
}: {
  issue: Issue;
  pull: GitHubPullRequest;
  criteria: CardCriteria;
  timeline: readonly TimelineEntry[];
  files: ReturnType<typeof usePullFiles>;
}) {
  const { t } = useT("factory");
  const { t: workbench } = useT("workbench");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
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

  const lines = readingOrder(list, { viewed: {}, refused: refusedCriteria(criteria, timeline), shared: sharedFiles(read ?? []) });
  const { open } = useIssueCode();
  const reason = (r: ReadingReason) => {
    if (r.kind === "refused") return workbench(($) => $.guide.reason.refused, { ids: r.ids.join(", ") });
    if (r.kind === "shared") return workbench(($) => $.guide.reason.shared, { numbers: r.numbers.map((n) => `#${n}`).join(", ") });
    return workbench(($) => $.guide.reason[r.kind]);
  };

  return (
    <ViewBox
      icon={FileCode}
      title={workbench(($) => $.guide.order)}
      aside={total ? `${t(($) => $.view.review.files, { count: total })}, +${pull.additions ?? 0} −${pull.deletions ?? 0}` : undefined}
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

function Checks({ issue, pull, base, readOnly, onComments }: { issue: Issue; pull: GitHubPullRequest; /** The branch it goes to, where its files can be read. */ base?: string; readOnly: boolean; onComments: () => void }) {
  const { t } = useT("factory");
  const { t: review } = useT("review");
  const { state, passed, failed, total } = checkState(pull);
  const conflicts = hasConflicts(pull);
  const mergeable = String(pull.mergeable ?? "").toLowerCase() === "mergeable";
  const open = pull.state === "open" || pull.state === "draft";
  const aside = state === "passed" ? t(($) => $.view.review.passing) : state === "failed" ? t(($) => $.view.review.failing) : undefined;

  return (
    <ViewBox icon={ShieldCheck} title={t(($) => $.view.review.checks)} aside={aside} tone={state === "passed" ? "success" : "warning"}>
      <ViewLine
        icon={state === "passed" ? Check : state === "failed" ? X : CircleHelp}
        tone={state === "failed" ? "warning" : "muted"}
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
          tone={conflicts ? "warning" : "muted"}
          note={conflicts ? t(($) => $.view.review.conflicts) : mergeable ? t(($) => $.view.review.no_conflicts) : t(($) => $.view.review.conflicts_unknown)}
        >
          <a href={pull.html_url} target="_blank" rel="noreferrer noopener" className={LINK}>
            {base ? t(($) => $.view.review.pull_to, { number: pull.number, branch: base }) : t(($) => $.view.review.pull, { number: pull.number })}
          </a>
        </ViewLine>
      )}
      {open && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-2">
          <TaskMerge issue={issue} pull={pull} />
          <Button variant="ghost" size="xs" onClick={onComments}>
            {t(($) => $.view.review.send_back)}
          </Button>
        </div>
      )}
    </ViewBox>
  );
}
