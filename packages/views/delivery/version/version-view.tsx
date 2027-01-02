"use client";

/**
 * A version read from its task: where it is on its road, what it takes, what is
 * not settled before it leaves, where it arrived and the way back. Someone
 * merges each departure; the server then writes the arrival and this follows.
 */

import { useQuery } from "@tanstack/react-query";
import { projectVersionsOptions } from "@multica/core/delivery/queries";
import { roadName, versionStops, type RoadStop } from "@multica/core/delivery/roads";
import type { LinkIssue, ProjectVersion } from "@multica/core/delivery/types";
import { issuePullRequestsOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { sectionBody, withoutSection } from "@multica/core/dossier";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { GitHubPullRequest, Issue, TimelineEntry } from "@multica/core/types";
import { Check, Circle, ExternalLink, FileText, GitMerge, GitPullRequest, Megaphone, Package, Rocket, ShieldCheck, TriangleAlert, Undo2 } from "@multica/ui/icons";
import { buttonVariants } from "@multica/ui/components/ui/button";
import { ReadonlyContent } from "../../editor";
import { useT, useTimeAgo } from "../../i18n";
import { useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { withoutCriteriaBlock } from "../../issues/components/criteria/criteria-block";
import { AppLink } from "../../navigation";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { usePlan } from "../../projects/components/plan/use-plan";
import { MergeButton, useMergeLabel } from "../../review-queue/merge-button";
import { useTrainMerge } from "../../review-queue/use-train-merge";
import { useDeparture } from "../../task-chat/step-exits";
import { ViewBox, ViewLine, ViewPage } from "../../window/task-view/shell";
import { StepDecision } from "../../window/task-view/step-decision";
import { RoadLine } from "./road-line";
import { risksOf, TaskRiskList, useTaskFacts } from "./task-risks";

const NO_TIMELINE: TimelineEntry[] = [];

/** The section of a version's task that holds what customers will read. The server asks agents for it. */
const CUSTOMERS = "customers";

/** More than this many tasks are shown when asked for. */
const FIRST_TASKS = 12;

export function VersionView({ issue, version, readOnly }: { issue: Issue; version: ProjectVersion; /** Nothing is settled from here: looked at only, or the buttons stand around the view. */ readOnly: boolean }) {
  const { t } = useT("delivery");
  const timeAgo = useTimeAgo();
  const table = usePlanStore((s) => s.settings.verdictTable);
  const customers = sectionBody(issue.description, CUSTOMERS);
  // The criteria are above, in what was checked: they are not written twice.
  const others = withoutSection(issue.description, CUSTOMERS);
  const rest = (withoutCriteriaBlock(others, table) ?? others).trim();
  const stops = versionStops(version.road, version.arrivals);
  const tasks = version.tasks.map((task) => task.issue);
  const said = (stop: RoadStop, index: number) => {
    if (index === 0) return t(($) => $.version.task_count, { count: tasks.length });
    const { arrival } = stop;
    if (stop.state === "reverted") return t(($) => $.view.reverted, { number: arrival!.reverted_by_number! });
    if (arrival) return timeAgo(arrival.merged_at);
    if (stop.state === "skipped") return t(($) => $.view.skipped);
    if (stop.state === "jumped") return t(($) => $.view.jumped);
    return stop.optional ? t(($) => $.facts.if_needed) : stop.state === "next" ? t(($) => $.view.next) : t(($) => $.view.ahead);
  };
  const lead = version.released_at
    ? t(($) => $.view.released, { branch: stops.at(-1)?.branch ?? "", time: timeAgo(version.released_at) })
    : version.origin === "hotfix"
      ? t(($) => $.view.hotfix, { road: roadName(version.road) })
      : t(($) => $.view.lead, { road: roadName(version.road) });

  return (
    <ViewPage title={<bdi>{issue.title}</bdi>} lead={`${version.repository} · ${lead}`}>
      <RoadLine
        label={t(($) => $.facts.label, { repository: version.repository })}
        chips={stops.map((stop, i) => ({ branch: stop.branch, optional: stop.optional, state: stop.state, said: said(stop, i) }))}
      />
      {!readOnly && (
        <StepDecision
          key={issue.id}
          issue={issue}
          words={{
            title: t(($) => $.view.decide),
            on: (step) => t(($) => $.view.on, { step }),
            back: t(($) => $.view.back),
            said: (step, agent) => (agent ? t(($) => $.view.then_starts, { step, agent }) : t(($) => $.view.then, { step })),
          }}
        />
      )}
      <div className="grid items-start gap-3 @2xl/view:grid-cols-2">
        <Taken version={version} tasks={tasks} />
        <div className="flex min-w-0 flex-col gap-3">
          <BeforeLeaving issue={issue} tasks={tasks} released={!!version.released_at} readOnly={readOnly} />
          <WayBack version={version} stops={stops} />
        </div>
      </div>
      {customers && (
        <ViewBox icon={Megaphone} title={t(($) => $.view.customers)}>
          <div className="text-label">
            <ReadonlyContent content={customers} />
          </div>
        </ViewBox>
      )}
      {rest && (
        <ViewBox icon={FileText} title={t(($) => $.view.written)}>
          <div className="text-label">
            <ReadonlyContent content={rest} />
          </div>
        </ViewBox>
      )}
    </ViewPage>
  );
}

function Taken({ version, tasks }: { version: ProjectVersion; tasks: LinkIssue[] }) {
  const { t } = useT("delivery");
  const others = version.other_pull_requests;
  return (
    <ViewBox icon={Package} title={t(($) => $.view.takes)} aside={t(($) => $.version.task_count, { count: tasks.length })}>
      {tasks.length > 0 && <TaskRiskList tasks={tasks} first={FIRST_TASKS} />}
      {tasks.length === 0 && others.length === 0 && <p className="text-label text-muted-foreground">{t(($) => $.view.takes_nothing)}</p>}
      {others.length > 0 && (
        <details className="text-label">
          <summary className="cursor-pointer text-caption text-muted-foreground">{t(($) => $.view.others, { count: others.length })}</summary>
          <ul className="mt-1.5 flex flex-col gap-1">
            {others.map((pr) => (
              <li key={pr.number} className="min-w-0 truncate">
                <a href={pr.url} target="_blank" rel="noreferrer noopener" className="hover:underline">
                  <span className="mr-1.5 text-muted-foreground tabular-nums">#{pr.number}</span>
                  <bdi>{pr.title}</bdi>
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
      {version.reverted.length > 0 && (
        <p className="text-caption text-muted-foreground">{t(($) => $.version.reverted_count, { count: version.reverted.length })}</p>
      )}
    </ViewBox>
  );
}

function BeforeLeaving({ issue, tasks, released, readOnly }: { issue: Issue; tasks: LinkIssue[]; released: boolean; readOnly: boolean }) {
  const { t } = useT("delivery");
  const facts = useTaskFacts(tasks);
  const pulls = useQuery(issuePullRequestsOptions(issue.id)).data?.pull_requests ?? [];
  const timeline = useQuery(issueTimelineOptions(issue.id)).data ?? NO_TIMELINE;
  const criteria = useCardCriteria(issue, timeline);
  const unsettled = tasks.filter((task) => risksOf(facts?.get(task.id)).length > 0).length;
  const known = !!facts || tasks.length === 0;
  return (
    <ViewBox
      icon={ShieldCheck}
      title={released ? t(($) => $.view.checked) : t(($) => $.view.before)}
      aside={!known ? undefined : unsettled > 0 ? t(($) => $.view.to_settle) : t(($) => $.view.settled)}
      tone={unsettled > 0 ? "warning" : "success"}
    >
      {!known ? (
        <ViewLine icon={Circle}>{t(($) => $.view.unknown)}</ViewLine>
      ) : unsettled > 0 ? (
        <ViewLine icon={TriangleAlert} tone="warning">
          {t(($) => $.view.unsettled, { count: unsettled })}
        </ViewLine>
      ) : (
        <ViewLine icon={Check} tone="success">
          {t(($) => $.view.nothing_open)}
        </ViewLine>
      )}
      {/* What the task's own criteria say of leaving, with a tick only where someone judged it held. */}
      {criteria.rows.map((row) => (
        <ViewLine
          key={row.id}
          icon={row.verdict?.value === "held" ? Check : row.verdict ? TriangleAlert : Circle}
          tone={row.verdict?.value === "held" ? "success" : row.verdict ? "warning" : "muted"}
        >
          <bdi>{row.text}</bdi>
        </ViewLine>
      ))}
      {pulls.map((pull) => (
        <Departure key={pull.id} issue={issue} pull={pull} readOnly={readOnly} />
      ))}
      {pulls.length === 0 && !released && <ViewLine icon={GitPullRequest}>{t(($) => $.view.no_pull)}</ViewLine>}
    </ViewBox>
  );
}

/** A pull request that takes the version to its next branch, merged only as the review queue allows. */
function Departure({ issue, pull, readOnly }: { issue: Issue; pull: GitHubPullRequest; readOnly: boolean }) {
  const { t } = useT("delivery");
  const { train } = usePlanHost();
  const open = pull.state === "open" || pull.state === "draft";
  const failed = pull.checks_failed ?? 0;
  const note = !open
    ? undefined
    : failed > 0
      ? t(($) => $.view.checks_failed, { count: failed })
      : pull.checks_total
        ? t(($) => $.view.checks, { passed: pull.checks_passed ?? 0, total: pull.checks_total })
        : t(($) => $.view.no_checks);
  return (
    <div className="flex flex-col gap-1.5">
      <ViewLine
        icon={pull.state === "merged" ? Check : failed > 0 ? TriangleAlert : GitPullRequest}
        tone={pull.state === "merged" ? "success" : failed > 0 ? "warning" : "muted"}
        note={note}
      >
        <a href={pull.html_url} target="_blank" rel="noreferrer noopener" className="hover:underline">
          <span className="mr-1.5 text-muted-foreground tabular-nums">#{pull.number}</span>
          <bdi>{pull.title}</bdi>
        </a>
      </ViewLine>
      {open && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 pl-5.5">
          {train && (pull.provider ?? "github") === "github" ? (
            <Merge issue={issue} pull={pull} />
          ) : (
            <a className={buttonVariants({ variant: "outline", size: "xs" })} href={pull.html_url} target="_blank" rel="noreferrer noopener">
              {t(($) => $.view.open_pull)}
              <ExternalLink />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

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
  const into = useMergeLabel(merge);
  const departure = useDeparture(issue);
  return (
    <>
      {merge.note && <span className="min-w-0 flex-1 text-caption text-muted-foreground">{merge.note}</span>}
      <MergeButton merge={merge} label={departure?.label ?? into} icon={departure ? <Rocket /> : <GitMerge />} />
    </>
  );
}

/** What was there before, from the project's own versions. Nothing is undone from here. */
function WayBack({ version, stops }: { version: ProjectVersion; stops: RoadStop[] }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const timeAgo = useTimeAgo();
  const { data } = useQuery(projectVersionsOptions(wsId, version.project_id));
  const end = version.road.branches.at(-1)?.branch ?? "";
  const until = version.released_at ?? new Date().toISOString();
  // Another road may end elsewhere: only what reached the same branch can be gone back to.
  const before = (data?.versions ?? [])
    .filter((v) => v.id !== version.id && v.repository === version.repository && v.released_at && v.released_at < until && v.road.branches.at(-1)?.branch === end)
    .toSorted((a, b) => b.released_at!.localeCompare(a.released_at!))[0];
  const arrived = stops.filter((stop) => stop.state === "arrived" && stop.arrival);
  return (
    <ViewBox icon={Undo2} title={t(($) => $.view.way_back)}>
      {before ? (
        <ViewLine icon={Check} tone="success" note={timeAgo(before.released_at!)}>
          {before.issue ? (
            <AppLink href={paths.issueDetail(issueRouteRef(before.issue))} className="hover:underline">
              {t(($) => $.view.previous, { id: before.issue.identifier, branch: end })}
            </AppLink>
          ) : (
            t(($) => $.view.previous_gone, { branch: end })
          )}
        </ViewLine>
      ) : (
        data && <ViewLine icon={Circle}>{t(($) => $.view.no_previous, { branch: end })}</ViewLine>
      )}
      {arrived.map((stop) => (
        <ViewLine key={stop.branch} icon={Undo2}>
          {t(($) => $.view.undo, { branch: stop.branch, number: stop.arrival!.pr_number })}
        </ViewLine>
      ))}
    </ViewBox>
  );
}
