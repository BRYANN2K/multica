import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, FolderGit2, FolderPlus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "@multica/views/i18n";
import type { ForkGitRefsResult, ForkProjectEntry } from "@shared/fork-workbench";
import { Picker, type PickerGroup, type PickerItem } from "./picker";
import { allSourcesOptions, forkKeys } from "./queries";
import { sourceDetail, sourceLabel, useSource } from "./use-source";
import { useWorkbenchStore } from "./workbench-store";
import type { WorkbenchT } from "./workbench-t";

const item = (source: ForkProjectEntry, t: WorkbenchT): PickerItem => ({
  value: source.path,
  label: sourceLabel(source),
  detail: sourceDetail(source, t),
  keywords: [source.path],
});

function group(t: WorkbenchT, heading: string, sources: ForkProjectEntry[]): PickerGroup {
  return { heading, items: sources.map((source) => item(source, t)) };
}

/** Update a repository's remote branches, then everything read from it. */
export function useFetchRepo(root: string) {
  const { t } = useT("workbench");
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await window.desktopAPI.forkWorkbench.fetchRepo(root);
      if (!result.ok) throw new Error(result.error || "git fetch failed");
    },
    onSuccess: () => client.invalidateQueries({ queryKey: forkKeys.repo(root) }),
    onError: (error) => toast.error(t(($) => $.source.fetch_failed), { description: error.message }),
  });
}

/** Which folder the workbench looks at: this project's first, then the rest. */
export function SourcePicker({ className }: { className?: string }) {
  const { t } = useT("workbench");
  const { source, sources, projectTitle, loading } = useSource();
  const pickRoot = useWorkbenchStore((state) => state.pickRoot);
  const client = useQueryClient();
  const [opened, setOpened] = useState(false);
  const all = useQuery({ ...allSourcesOptions(), enabled: opened });
  const own = new Set(sources.map((entry) => entry.path));
  const others = (all.data ?? []).filter((entry) => !own.has(entry.path));

  const addFolder = async () => {
    const added = await window.desktopAPI.forkWorkbench.addProjectDir();
    if (!added.ok || !added.path) return;
    await client.invalidateQueries({ queryKey: forkKeys.sources });
    pickRoot(added.path);
  };

  return (
    <Picker
      label={t(($) => $.source.label)}
      icon={FolderGit2}
      text={source ? sourceLabel(source) : loading ? t(($) => $.source.finding) : t(($) => $.source.choose)}
      value={source?.path}
      onPick={pickRoot}
      onOpen={() => setOpened(true)}
      placeholder={t(($) => $.source.search)}
      className={className}
      groups={[
        group(t, projectTitle || t(($) => $.source.this_project), sources),
        group(t, t(($) => $.source.local), others.filter((entry) => entry.source !== "worktree" && !entry.isBare)),
        group(t, t(($) => $.source.worktrees), others.filter((entry) => entry.source === "worktree")),
        group(t, t(($) => $.source.caches), others.filter((entry) => entry.isBare)),
      ]}
      footer={(close) => (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            close();
            void addFolder();
          }}
        >
          <FolderPlus />
          {t(($) => $.source.add)}
        </Button>
      )}
    />
  );
}

/** Branches as picker groups, local first. */
export function branchGroups(t: WorkbenchT, refs: ForkGitRefsResult | undefined, first: PickerItem[] = []): PickerGroup[] {
  const branch = (name: string): PickerItem => ({
    value: name,
    label: name,
    mono: true,
    detail: name === refs?.currentBranch ? t(($) => $.source.checked_out) : undefined,
  });
  return [
    { items: first },
    { heading: t(($) => $.source.local_branches), items: (refs?.localBranches ?? []).map(branch) },
    { heading: t(($) => $.source.remote_branches), items: (refs?.remoteBranches ?? []).map(branch) },
  ];
}

export function FetchFooter({ root }: { root: string }) {
  const { t } = useT("workbench");
  const fetchRepo = useFetchRepo(root);
  return (
    <Button variant="ghost" size="xs" disabled={fetchRepo.isPending} onClick={() => fetchRepo.mutate()}>
      <Download />
      {fetchRepo.isPending ? t(($) => $.source.fetching) : t(($) => $.source.fetch)}
    </Button>
  );
}
