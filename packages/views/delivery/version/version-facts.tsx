"use client";

/**
 * What a studio's map says of versions, and the door to preparing one. Both
 * say nothing when the project has set nothing, and neither creates anything.
 */

import { useQuery } from "@tanstack/react-query";
import { projectVersionsOptions } from "@multica/core/delivery/queries";
import { advisedRoad } from "@multica/core/delivery/roads";
import type { ProjectVersions, VersionRepository } from "@multica/core/delivery/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { resolveProjectWorkflow, issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useIsGuest } from "@multica/core/permissions";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow } from "@multica/core/types";
import { Rocket } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { useT, useTimeAgo } from "../../i18n";
import { openPrepareVersion } from "../open";
import { RoadLine, roadChips, type RoadChip } from "./road-line";

/** What the project says of its versions, and whether this studio is where they are made. */
export function useVersionStudio(projectId: string | null | undefined, workflowId: string | null | undefined) {
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const versions = useQuery(projectVersionsOptions(wsId, projectId ?? "")).data;
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data;
  const projects = useQuery({ ...projectListOptions(wsId), enabled: !!projectId }).data;
  const project = projects?.find((p) => p.id === projectId);
  // A project that names neither a studio nor a road has no versions to speak of.
  const set = !!versions?.supported && (!!versions.version_workflow_id || versions.repositories.some((r) => r.roads.length > 0));
  const studio = versions?.version_workflow_id ?? (project && workflows ? resolveProjectWorkflow(workflows, project)?.id : undefined);
  const here = set && !!workflowId && studio === workflowId;
  return {
    versions: set ? (versions as ProjectVersions) : null,
    /** Versions of the project are made in this studio. */
    here,
    /** A version can be prepared from here. */
    canPrepare: here && !guest,
  };
}

/** Nothing outside the studio of versions, for guests, or on a server without them. */
export function PrepareVersionButton({
  projectId,
  workflowId,
  className,
}: {
  projectId: string | null | undefined;
  workflowId: string | null | undefined;
  className?: string;
}) {
  const { t } = useT("delivery");
  const { canPrepare } = useVersionStudio(projectId, workflowId);
  if (!canPrepare) return null;
  return (
    <Button size="sm" className={cn("shrink-0", className)} onClick={() => openPrepareVersion(projectId!)}>
      <Rocket aria-hidden />
      {t(($) => $.version.prepare)}
    </Button>
  );
}

/** Work is merged from a studio that says so, or that reads code. */
const merges = (workflow: FactoryWorkflow) => !!workflow.merged_status_key || workflow.steps.some((step) => step.view === "review");

/**
 * Over a studio's map: the whole road where versions are made; where code is
 * merged, only how far the first branch is ahead.
 */
export function VersionFacts({ projectId, workflow, className }: { projectId: string | null | undefined; workflow: FactoryWorkflow; className?: string }) {
  const { versions, here } = useVersionStudio(projectId, workflow.id);
  const repos = (versions?.repositories ?? []).filter((r) => r.roads.length > 0);
  if (repos.length === 0 || (!here && !merges(workflow))) return null;
  return (
    <div data-testid="version-facts" className={cn("flex flex-col items-center gap-1.5", className)}>
      {repos.map((repo) => (
        <RepositoryFact key={repo.repository} repo={repo} named={repos.length > 1} whole={here} />
      ))}
    </div>
  );
}

export function RepositoryFact({ repo, named, whole }: { repo: VersionRepository; named: boolean; whole: boolean }) {
  const { t } = useT("delivery");
  const timeAgo = useTimeAgo();
  const road = advisedRoad(repo.roads) ?? repo.roads[0]!;
  const waiting = repo.waiting.find((w) => w.road_key === road.key);
  // Work without a task is still work: it is counted as what it is.
  const ahead = (long: boolean) => {
    if (!waiting) return undefined;
    if (waiting.tasks.length > 0) return long ? t(($) => $.facts.merged, { count: waiting.tasks.length }) : t(($) => $.version.task_count, { count: waiting.tasks.length });
    if (waiting.pull_requests.length > 0) return t(($) => $.facts.pulls, { count: waiting.pull_requests.length });
    return t(($) => $.facts.nothing);
  };
  const chips: RoadChip[] = whole
    ? roadChips(road, (branch, i) => {
        if (i === 0) return ahead(false);
        const last = repo.branches.find((b) => b.branch === branch)?.last_arrival;
        if (last) return timeAgo(last.merged_at);
        return road.branches[i]!.optional ? t(($) => $.facts.if_needed) : t(($) => $.facts.never);
      })
    : [{ branch: road.branches[0]!.branch, said: ahead(true) }];
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-2">
      {named && <span className="text-caption text-muted-foreground">{repo.repository}</span>}
      <RoadLine chips={chips} label={t(($) => $.facts.label, { repository: repo.repository })} />
    </div>
  );
}
