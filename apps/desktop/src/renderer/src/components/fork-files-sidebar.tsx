// Fork-only right-docked Project Files sidebar panel (Orca / VS Code style).
// Clicking any file opens a full-page File Viewer tab in the main tab strip.

import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Search,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import type { ForkDirEntry, ForkProjectEntry } from "@shared/fork-workbench";
import { useTabStore } from "@/stores/tab-store";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";

function SidebarTreeBranch({
  projectRoot,
  relPath,
  depth,
  onOpenFile,
}: {
  projectRoot: string;
  relPath: string;
  depth: number;
  onOpenFile: (relPath: string) => void;
}) {
  const [entries, setEntries] = useState<ForkDirEntry[] | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    void window.desktopAPI.forkWorkbench
      .listDir(projectRoot, relPath)
      .then((list) => {
        if (active) setEntries(list);
      })
      .catch(() => {
        if (active) setEntries([]);
      });
    return () => {
      active = false;
    };
  }, [projectRoot, relPath]);

  if (!entries) {
    return (
      <div
        className="py-1 text-[11px] text-muted-foreground"
        style={{ paddingLeft: `${depth * 12 + 12}px` }}
      >
        Loading…
      </div>
    );
  }

  return (
    <>
      {entries.map((entry) => {
        const isOpen = !!expanded[entry.relativePath];
        if (entry.kind === "dir") {
          return (
            <div key={entry.relativePath}>
              <button
                type="button"
                onClick={() =>
                  setExpanded((prev) => ({
                    ...prev,
                    [entry.relativePath]: !prev[entry.relativePath],
                  }))
                }
                className="flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs text-foreground hover:bg-muted/60"
                style={{ paddingLeft: `${depth * 12 + 8}px` }}
              >
                {isOpen ? (
                  <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                )}
                {isOpen ? (
                  <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{entry.name}</span>
              </button>
              {isOpen && (
                <SidebarTreeBranch
                  projectRoot={projectRoot}
                  relPath={entry.relativePath}
                  depth={depth + 1}
                  onOpenFile={onOpenFile}
                />
              )}
            </div>
          );
        }
        return (
          <button
            key={entry.relativePath}
            type="button"
            onClick={() => onOpenFile(entry.relativePath)}
            className="flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            style={{ paddingLeft: `${depth * 12 + 22}px` }}
            title={entry.relativePath}
          >
            <File className="size-3.5 shrink-0 opacity-70" />
            <span className="truncate">{entry.name}</span>
          </button>
        );
      })}
    </>
  );
}

export function ForkFilesSidebar() {
  const open = useForkWorkbenchStore((s) => s.filesPanelOpen);
  const setOpen = useForkWorkbenchStore((s) => s.setFilesPanelOpen);
  const selectedProject = useForkWorkbenchStore((s) => s.selectedProjectPath);
  const setSelectedProject = useForkWorkbenchStore((s) => s.setSelectedProjectPath);

  const activeWorkspaceSlug = useTabStore((s) => s.activeWorkspaceSlug);
  const addTab = useTabStore((s) => s.addTab);
  const setActiveTab = useTabStore((s) => s.setActiveTab);

  const [projects, setProjects] = useState<ForkProjectEntry[]>([]);
  const [treeVersion, setTreeVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<string[]>([]);

  const loadProjects = useCallback(async () => {
    try {
      const list = await window.desktopAPI.forkWorkbench.listProjects();
      setProjects(list);
      const current = useForkWorkbenchStore.getState().selectedProjectPath;
      if (!current || !list.some((p) => p.path === current)) {
        const first = list[0]?.path || "";
        if (first) setSelectedProject(first);
      }
    } catch {
      // ignore
    }
  }, [setSelectedProject]);

  useEffect(() => {
    if (open) void loadProjects();
  }, [open, loadProjects]);

  useEffect(() => {
    if (!open || !selectedProject || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void window.desktopAPI.forkWorkbench
        .searchFiles(selectedProject, searchQuery)
        .then(setSearchResults)
        .catch(() => setSearchResults([]));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, selectedProject, searchQuery]);

  if (!open) return null;

  const openFileTab = (relPath: string) => {
    if (!activeWorkspaceSlug || !selectedProject) return;
    const qs = new URLSearchParams({ root: selectedProject, path: relPath }).toString();
    const id = addTab(`/${activeWorkspaceSlug}/file?${qs}`, "");
    if (id) setActiveTab(id);
  };

  const handleAddFolder = async () => {
    const res = await window.desktopAPI.forkWorkbench.addProjectDir();
    if (res.ok && res.path) {
      await loadProjects();
      setSelectedProject(res.path);
    }
  };

  const worktrees = projects.filter((p) => p.source === "worktree");
  const repos = projects.filter((p) => p.source !== "worktree");

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-l border-border bg-card">
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-2.5">
        <span className="text-xs font-semibold text-foreground">Project Files</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => void handleAddFolder()}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Add local folder"
          >
            <FolderPlus className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              void loadProjects();
              setTreeVersion((v) => v + 1);
            }}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Refresh"
          >
            <RefreshCw className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Close Files panel"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Project/Worktree selector + search */}
      <div className="space-y-1.5 border-b border-border p-2">
        <select
          value={selectedProject}
          onChange={(e) => {
            setSelectedProject(e.target.value);
            setSearchQuery("");
          }}
          className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-primary/50"
        >
          {worktrees.length > 0 && (
            <optgroup label="Active Agent Worktrees">
              {worktrees.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.name}
                  {p.branch ? ` (${p.branch})` : ""}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Local Projects">
            {repos.map((p) => (
              <option key={p.path} value={p.path}>
                {p.name}
                {p.branch ? ` (${p.branch})` : ""}
              </option>
            ))}
          </optgroup>
        </select>

        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 size-3 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter files…"
            className="h-7 w-full rounded-md border border-border bg-muted/40 pl-7 pr-2 text-xs text-foreground outline-none focus:border-primary/50 focus:bg-background"
          />
        </div>
      </div>

      {/* File tree / search results */}
      <div className="flex-1 overflow-y-auto py-1">
        {!selectedProject ? (
          <p className="p-3 text-xs text-muted-foreground">Select or add a project folder.</p>
        ) : searchQuery.trim() ? (
          searchResults.length === 0 ? (
            <p className="p-3 text-xs text-muted-foreground">No matching files.</p>
          ) : (
            searchResults.map((rel) => (
              <button
                key={rel}
                type="button"
                onClick={() => openFileTab(rel)}
                className={cn(
                  "flex w-full items-center gap-1.5 px-2.5 py-1 text-left font-mono text-[11px] text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
                title={rel}
              >
                <File className="size-3 shrink-0 opacity-70" />
                <span className="truncate">{rel}</span>
              </button>
            ))
          )
        ) : (
          <SidebarTreeBranch
            key={`${selectedProject}:${treeVersion}`}
            projectRoot={selectedProject}
            relPath=""
            depth={0}
            onOpenFile={openFileTab}
          />
        )}
      </div>
    </aside>
  );
}
