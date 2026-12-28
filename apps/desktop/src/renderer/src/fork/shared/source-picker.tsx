import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, FolderGit2, FolderPlus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import type { ForkGitRefsResult, ForkProjectEntry } from "@shared/fork-workbench";
import { Picker, type PickerGroup, type PickerItem } from "./picker";
import { allSourcesOptions, forkKeys } from "./queries";
import { sourceDetail, sourceLabel, useSource } from "./use-source";
import { useWorkbenchStore } from "./workbench-store";

const item = (source: ForkProjectEntry): PickerItem => ({
  value: source.path,
  label: sourceLabel(source),
  detail: sourceDetail(source),
  keywords: [source.path],
});

function group(heading: string, sources: ForkProjectEntry[]): PickerGroup {
  return { heading, items: sources.map(item) };
}

/** Update a repository's remote branches, then everything read from it. */
export function useFetchRepo(root: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await window.desktopAPI.forkWorkbench.fetchRepo(root);
      if (!result.ok) throw new Error(result.error || "git fetch failed");
    },
    onSuccess: () => client.invalidateQueries({ queryKey: forkKeys.repo(root) }),
    onError: (error) => toast.error("Fetch failed", { description: error.message }),
  });
}

/** Which folder the workbench looks at: this project's first, then the rest. */
export function SourcePicker({ className }: { className?: string }) {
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
      label="Folder"
      icon={FolderGit2}
      text={source ? sourceLabel(source) : loading ? "Finding folders" : "Choose a folder"}
      value={source?.path}
      onPick={pickRoot}
      onOpen={() => setOpened(true)}
      placeholder="Search folders and worktrees"
      className={className}
      groups={[
        group(projectTitle || "This project", sources),
        group("Local folders", others.filter((entry) => entry.source !== "worktree" && !entry.isBare)),
        group("Agent worktrees", others.filter((entry) => entry.source === "worktree")),
        group("Git caches", others.filter((entry) => entry.isBare)),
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
          Add a folder
        </Button>
      )}
    />
  );
}

/** Branches as picker groups, local first. */
export function branchGroups(refs: ForkGitRefsResult | undefined, first: PickerItem[] = []): PickerGroup[] {
  const branch = (name: string): PickerItem => ({
    value: name,
    label: name,
    mono: true,
    detail: name === refs?.currentBranch ? "Checked out" : undefined,
  });
  return [
    { items: first },
    { heading: "Local branches", items: (refs?.localBranches ?? []).map(branch) },
    { heading: "Remote branches", items: (refs?.remoteBranches ?? []).map(branch) },
  ];
}

export function FetchFooter({ root }: { root: string }) {
  const fetchRepo = useFetchRepo(root);
  return (
    <Button variant="ghost" size="xs" disabled={fetchRepo.isPending} onClick={() => fetchRepo.mutate()}>
      <Download />
      {fetchRepo.isPending ? "Fetching" : "Fetch remote branches"}
    </Button>
  );
}
