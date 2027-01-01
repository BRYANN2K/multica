"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectListOptions, projectResourcesOptions } from "@multica/core/projects";
import { reposIn, type ReadBranches, type ReleaseBranches } from "@multica/core/projects/branches";
import { projectPipelines, releaseOptions, releasePipelines, usePlanStore } from "@multica/core/projects/plan-store";
import { Package } from "@multica/ui/icons";
import { useTimeAgo, useT } from "../../i18n";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { BlockFrame, ROW, type BlockProps } from "./frame";

/** The repositories of the project on screen, else of every project. */
function useRepos(projectId: string | null) {
  const wsId = useWorkspaceId();
  const { data: projects = [] } = useQuery(projectListOptions(wsId));
  const pipelines = usePlanStore((state) => state.pipelines);
  const wanted = (projectId ? [projectId] : projects.map((p) => p.id)).filter((id) => projectPipelines({ pipelines }, wsId, id));
  const resources = useQueries({ queries: wanted.map((id) => projectResourcesOptions(wsId, id)) });
  return wanted.flatMap((id, index) =>
    releasePipelines(projectPipelines({ pipelines }, wsId, id), reposIn(resources[index]?.data ?? []))
      .map((pipeline) => ({ ...pipeline, projectId: id })),
  );
}

function Branches({ projectId, repo, named, names, read }: { projectId: string; repo: string; named: boolean; names: string[]; read: ReadBranches }) {
  const { t } = useT("panel");
  const timeAgo = useTimeAgo();
  const minutes = usePlanStore((s) => s.settings.branchMinutes);
  const { data } = useQuery<ReleaseBranches>(releaseOptions(useWorkspaceId(), projectId, repo, names, read, minutes));
  if (!data || data.branches.length < 2) return null;
  return (
    <div>
      {named && <p className="text-caption text-muted-foreground">{repo}</p>}
      {data.branches.map((branch) => {
        const waiting = branch.behind ? branch.behind.pulls.length + branch.behind.others : 0;
        return (
          <div key={branch.name} className={ROW}>
            <span className="min-w-14 flex-1 truncate" title={branch.name}>
              {branch.name}
            </span>
            <span className="min-w-0 truncate text-muted-foreground tabular-nums">
              {waiting > 0 ? t(($) => $.release.waiting, { count: waiting }) : timeAgo(new Date(branch.at).toISOString())}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ReleaseBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { readBranches } = usePlanHost();
  const projectId = typeof block.config?.project_id === "string" ? block.config.project_id : null;
  const repos = useRepos(projectId);
  if (!readBranches || repos.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.release)} icon={Package}>
      {repos.map(({ projectId, repo, names }) => (
        <Branches key={JSON.stringify([projectId, repo])} projectId={projectId} repo={repo} named={repos.length > 1} names={names} read={readBranches} />
      ))}
    </BlockFrame>
  );
}
