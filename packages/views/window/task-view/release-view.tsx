"use client";

/** Where the code of the task's project is, and what would leave at the next step. */

import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { issueVersionOptions, projectVersionsOptions } from "@multica/core/delivery/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueBehavesAs } from "@multica/core/issues";
import { childIssuesOptions } from "@multica/core/issues/queries";
import { projectDetailOptions, projectResourcesOptions } from "@multica/core/projects";
import { reposIn } from "@multica/core/projects/branches";
import { projectPipelines, releaseOptions, releasePipelines, usePlanStore } from "@multica/core/projects/plan-store";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue, Project } from "@multica/core/types";
import { Check, Circle, GitBranch, Package } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { TaskLinks } from "../../delivery/task-links";
import { RepositoryFact } from "../../delivery/version/version-facts";
import { VersionView } from "../../delivery/version/version-view";
import { useT } from "../../i18n";
import { AppLink } from "../../navigation";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { ReleaseLines } from "../../projects/components/plan/release-line";
import { usePlan } from "../../projects/components/plan/use-plan";
import { ViewBox, ViewEmpty, ViewFailed, ViewLine, ViewLoading, ViewPage } from "./shell";
import type { TaskViewProps } from "./types";

/** A version is read from what the server wrote of it; any other task, from the project's branches. */
export function ReleaseView(props: TaskViewProps) {
  const { issue, readOnly, actionsElsewhere } = props;
  const own = useQuery(issueVersionOptions(useWorkspaceId(), issue.id));
  if (own.isPending) return <ViewLoading />;
  if (own.isError) return <ViewFailed onRetry={() => void own.refetch()} />;
  return own.data.version ? <VersionView issue={issue} version={own.data.version} readOnly={readOnly || !!actionsElsewhere} /> : <BranchesView {...props} />;
}

function BranchesView({ issue, readOnly }: TaskViewProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const { readBranches } = usePlanHost();
  const projectId = issue.project_id ?? "";
  const project = useQuery({ ...projectDetailOptions(wsId, projectId), enabled: !!projectId });
  const resources = useQuery({ ...projectResourcesOptions(wsId, projectId), enabled: !!projectId });
  const pipelines = usePlanStore((state) => projectPipelines(state, wsId, projectId));
  const versions = useQuery(projectVersionsOptions(wsId, projectId)).data;
  const roads = (versions?.repositories ?? []).filter((r) => r.roads.length > 0);

  if (!projectId) return <ViewEmpty icon={GitBranch} title={t(($) => $.view.release.no_project)} />;
  // The project's own roads say more than the branches one computer was told of.
  if (roads.length > 0) {
    return (
      <ViewPage title={t(($) => $.view.release.title)} lead={t(($) => $.view.release.lead)}>
        {roads.map((repo) => (
          <div key={repo.repository} className="flex">
            <RepositoryFact repo={repo} named={roads.length > 1} whole />
          </div>
        ))}
        <TaskLinks issue={issue} />
      </ViewPage>
    );
  }
  if (!readBranches) return <ViewEmpty icon={GitBranch} title={t(($) => $.view.release.no_host)} />;
  if (project.isPending || resources.isPending) return <ViewLoading />;
  if (project.isError || resources.isError) {
    return (
      <ViewFailed
        onRetry={() => {
          void project.refetch();
          void resources.refetch();
        }}
      />
    );
  }
  const repos = reposIn(resources.data);
  if (repos.length === 0) return <ViewEmpty icon={GitBranch} title={t(($) => $.view.release.no_repo)} />;
  const lines = releasePipelines(pipelines, repos);
  if (lines.length === 0) {
    return <ViewEmpty icon={GitBranch} title={t(($) => $.view.release.unconfigured)} hint={t(($) => $.view.release.unconfigured_hint)} />;
  }
  return <Release issue={issue} project={project.data} lines={lines} readOnly={readOnly} />;
}

function Release({ issue, project, lines, readOnly }: { issue: Issue; project: Project; lines: ReturnType<typeof releasePipelines>; readOnly: boolean }) {
  const { t } = useT("factory");
  const { t: plans } = useT("plan");
  const wsId = useWorkspaceId();
  const { readBranches } = usePlanHost();
  const minutes = usePlanStore((s) => s.settings.branchMinutes);
  const plan = usePlan(wsId);
  const cards = useMemo(() => plan.cards.filter((card) => card.issue.project_id === project.id), [plan.cards, project.id]);
  // The same reads as the lines above the list, so nothing is read twice.
  const states = useQueries({
    queries: lines.map(({ repo, names }) => releaseOptions(wsId, project.id, repo, names, readBranches!, minutes)),
  });
  const children = useQuery(childIssuesOptions(wsId, issue.id)).data ?? [];
  const paths = useWorkspacePaths();

  return (
    <ViewPage title={t(($) => $.view.release.title)} lead={t(($) => $.view.release.lead)}>
      <div className="overflow-hidden rounded-card border bg-card shadow-surface empty:hidden [&>div]:border-b-0 [&>div+div]:border-t">
        <ReleaseLines project={project} cards={cards} plan={plan} readOnly={readOnly} />
      </div>
      {lines.map(({ repo }, i) => {
        const state = states[i]!;
        if (state.isPending) return <ViewLoading key={repo} />;
        if (state.isError) {
          return (
            <p key={repo} role="alert" className="flex items-center gap-2 text-label text-muted-foreground">
              {plans(($) => $.release.failed, { repo, message: state.error.message })}
              <Button variant="outline" size="xs" onClick={() => void state.refetch()}>
                {t(($) => $.view.retry)}
              </Button>
            </p>
          );
        }
        if (!state.data.here) return <p key={repo} className="text-label text-muted-foreground">{plans(($) => $.release.not_here, { repo })}</p>;
        return state.data.branches.slice(1).map((branch) => {
          const behind = branch.behind;
          const count = (behind?.pulls.length ?? 0) + (behind?.others ?? 0);
          return (
            <ViewBox
              key={`${repo} ${branch.name}`}
              icon={Package}
              title={t(($) => $.view.release.leaving, { branch: branch.name })}
              aside={lines.length > 1 ? repo : count || undefined}
            >
              {count === 0 ? (
                <p className="text-label text-muted-foreground">{t(($) => $.view.release.level, { branch: branch.name })}</p>
              ) : (
                <>
                  {behind!.pulls.map((pull) => (
                    <ViewLine key={pull.number} icon={Check} tone="success">
                      <span className="mr-1.5 text-muted-foreground tabular-nums">#{pull.number}</span>
                      {pull.title}
                    </ViewLine>
                  ))}
                  {behind!.others > 0 && (
                    <p className="text-caption text-muted-foreground">{plans(($) => $.release.others, { count: behind!.others })}</p>
                  )}
                </>
              )}
            </ViewBox>
          );
        });
      })}
      {children.length > 0 && (
        <ViewBox icon={Package} title={t(($) => $.view.release.in_task)} aside={children.length}>
          {children.map((child) => {
            const done = issueBehavesAs(child, "done");
            return (
              <ViewLine key={child.id} icon={done ? Check : Circle} tone={done ? "success" : "muted"}>
                <AppLink href={paths.issueDetail(issueRouteRef(child))} className="hover:underline">
                  {child.title}
                </AppLink>
              </ViewLine>
            );
          })}
        </ViewBox>
      )}
      <p className="text-caption text-muted-foreground">{t(($) => $.view.release.not_recorded)}</p>
    </ViewPage>
  );
}
