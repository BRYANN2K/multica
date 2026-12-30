"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectListOptions, projectResourcesOptions } from "@multica/core/projects";
import { branchNames, reposIn, type ReadBranches, type ReleaseBranches } from "@multica/core/projects/branches";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { Package } from "@multica/ui/icons";
import { useTimeAgo, useT } from "../../i18n";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { BlockFrame, ROW, type BlockProps } from "./frame";

/** The repositories of the project on screen, else of every project. */
function useRepos(projectId: string | null): string[] {
  const wsId = useWorkspaceId();
  const { data: projects = [] } = useQuery(projectListOptions(wsId));
  const wanted = projectId ? [projectId] : projects.map((p) => p.id);
  const resources = useQueries({ queries: wanted.map((id) => projectResourcesOptions(wsId, id)) });
  return reposIn(resources.flatMap((r) => r.data ?? []));
}

function Branches({ repo, named, names, read }: { repo: string; named: boolean; names: string[]; read: ReadBranches }) {
  const { t } = useT("panel");
  const timeAgo = useTimeAgo();
  const every = usePlanStore((s) => s.settings.branchMinutes) * 60_000;
  // The same read as the plan's release line, so both share one look at the remote.
  const { data } = useQuery<ReleaseBranches>({
    queryKey: ["plan", "branches", repo, names],
    queryFn: () => read(repo, names),
    staleTime: every,
    refetchInterval: every,
    networkMode: "always",
  });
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
  const names = branchNames(usePlanStore((s) => s.settings.releaseBranches));
  const projectId = typeof block.config?.project_id === "string" ? block.config.project_id : null;
  const repos = useRepos(projectId);
  if (!readBranches || repos.length === 0 || names.length < 2) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.release)} icon={Package}>
      {repos.map((repo) => (
        <Branches key={repo} repo={repo} named={repos.length > 1} names={names} read={readBranches} />
      ))}
    </BlockFrame>
  );
}
