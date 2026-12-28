import { useQuery } from "@tanstack/react-query";
import type { ForkProjectEntry } from "@shared/fork-workbench";
import { allSourcesOptions, projectSourcesOptions } from "./queries";
import { useWorkbenchStore } from "./workbench-store";

const NONE: ForkProjectEntry[] = [];

/** The folder every workbench view shows, and the others the project offers. */
export function useSource() {
  const context = useWorkbenchStore((state) => state.context);
  const picked = useWorkbenchStore((state) => state.roots[context?.projectId ?? ""]);
  const project = useQuery({
    ...projectSourcesOptions(context?.repoUrls ?? [], context?.localDirs ?? []),
    enabled: context !== null,
  });
  const sources = project.data ?? NONE;
  const own = sources.find((source) => source.path === picked);
  // A folder from outside the project was picked, or its worktree is gone.
  const elsewhere = useQuery({
    ...allSourcesOptions(),
    enabled: Boolean(picked) && project.isSuccess && !own,
  });
  const source = own ?? elsewhere.data?.find((entry) => entry.path === picked) ?? sources[0] ?? null;
  return {
    source: elsewhere.isLoading ? null : source,
    sources,
    projectTitle: context?.title ?? "",
    loading: project.isPending || elsewhere.isLoading,
  };
}

/** How a folder is named wherever one is shown. */
export function sourceLabel(source: ForkProjectEntry): string {
  return source.worktreeTask ? `${source.worktreeTask} · ${source.name}` : source.name;
}

export function sourceDetail(source: ForkProjectEntry): string {
  if (source.isBare) return "Git cache";
  const kind = source.source === "worktree" ? "Agent worktree" : "Local folder";
  return source.branch ? `${kind} · ${source.branch}` : kind;
}
