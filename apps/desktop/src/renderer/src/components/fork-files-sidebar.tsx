// Fork-only right-docked Project Files sidebar panel (Orca / VS Code style).
// Automatically scoped to the active Multica project (Local checkout, active
// agent worktrees of that project, or Multica's local bare Git cache for K3s
// projects). Clicking any file opens a full-page File Viewer tab.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronRight,
  Download,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  RefreshCw,
  Search,
  X,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import type { ForkDirEntry, ForkGitRefsResult, ForkProjectEntry } from "@shared/fork-workbench";
import { useTabStore } from "@/stores/tab-store";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";

const SHOW_ALL_SENTINEL = "__fork_show_all_sources__";
const SCOPE_TO_PROJECT_SENTINEL = "__fork_scope_to_project__";

function SidebarTreeBranch({
  projectRoot,
  relPath,
  gitRef,
  depth,
  onOpenFile,
}: {
  projectRoot: string;
  relPath: string;
  gitRef?: string;
  depth: number;
  onOpenFile: (relPath: string) => void;
}) {
  const [entries, setEntries] = useState<ForkDirEntry[] | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    void window.desktopAPI.forkWorkbench
      .listDir(projectRoot, relPath, false, gitRef || undefined)
      .then((list) => {
        if (active) setEntries(list);
      })
      .catch(() => {
        if (active) setEntries([]);
      });
    return () => {
      active = false;
    };
  }, [projectRoot, relPath, gitRef]);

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
                  gitRef={gitRef}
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

function sourceBadgeLabel(source: ForkProjectEntry | null): string | null {
  if (!source) return null;
  if (source.isBare || source.source === "bare") return "Git cache";
  if (source.source === "worktree") return "Worktree";
  return "Local";
}

export function ForkFilesSidebar() {
  const open = useForkWorkbenchStore((s) => s.filesPanelOpen);
  const setOpen = useForkWorkbenchStore((s) => s.setFilesPanelOpen);
  const activeProjectTitle = useForkWorkbenchStore((s) => s.activeMulticaProjectTitle);
  const projectSources = useForkWorkbenchStore((s) => s.projectSources);
  const projectSourcesLoading = useForkWorkbenchStore((s) => s.projectSourcesLoading);
  const allSources = useForkWorkbenchStore((s) => s.allSources);
  const setAllSources = useForkWorkbenchStore((s) => s.setAllSources);
  const showAllSources = useForkWorkbenchStore((s) => s.showAllSources);
  const setShowAllSources = useForkWorkbenchStore((s) => s.setShowAllSources);
  const selectedProject = useForkWorkbenchStore((s) => s.selectedProjectPath);
  const setSelectedProject = useForkWorkbenchStore((s) => s.setSelectedProjectPath);
  const selectedRef = useForkWorkbenchStore((s) => s.selectedRef);
  const setSelectedRef = useForkWorkbenchStore((s) => s.setSelectedRef);
  const bumpSourcesVersion = useForkWorkbenchStore((s) => s.bumpSourcesVersion);

  const activeWorkspaceSlug = useTabStore((s) => s.activeWorkspaceSlug);
  const addTab = useTabStore((s) => s.addTab);
  const setActiveTab = useTabStore((s) => s.setActiveTab);

  const [treeVersion, setTreeVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<string[]>([]);
  const [bareRefs, setBareRefs] = useState<ForkGitRefsResult | null>(null);
  const [fetching, setFetching] = useState(false);

  const loadAllSources = useCallback(async () => {
    try {
      const list = await window.desktopAPI.forkWorkbench.listProjects();
      setAllSources(list);
    } catch {
      // ignore
    }
  }, [setAllSources]);

  useEffect(() => {
    if (open && showAllSources) {
      void loadAllSources();
    }
  }, [open, showAllSources, loadAllSources]);

  const activeSource = useMemo(() => {
    return (
      projectSources.find((p) => p.path === selectedProject) ??
      allSources.find((p) => p.path === selectedProject) ??
      null
    );
  }, [projectSources, allSources, selectedProject]);

  const isBare = Boolean(activeSource?.isBare || activeSource?.source === "bare");
  const browseRef = isBare ? selectedRef || bareRefs?.defaultBase || "" : "";

  useEffect(() => {
    if (!open || !selectedProject || !isBare) {
      setBareRefs(null);
      return;
    }
    let active = true;
    void window.desktopAPI.forkWorkbench
      .listGitRefs(selectedProject)
      .then((res) => {
        if (!active) return;
        setBareRefs(res);
        if (res.ok && !useForkWorkbenchStore.getState().selectedRef) {
          const defaultBranch =
            res.localBranches[0] || res.remoteBranches[0] || res.defaultBase || "";
          if (defaultBranch) setSelectedRef(defaultBranch);
        }
      })
      .catch(() => {
        if (active) setBareRefs(null);
      });
    return () => {
      active = false;
    };
  }, [open, selectedProject, isBare, treeVersion, setSelectedRef]);

  useEffect(() => {
    if (!open || !selectedProject || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void window.desktopAPI.forkWorkbench
        .searchFiles(selectedProject, searchQuery, browseRef || undefined)
        .then(setSearchResults)
        .catch(() => setSearchResults([]));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, selectedProject, searchQuery, browseRef]);

  const bareBranchOptions = useMemo(() => {
    if (!bareRefs?.ok) return [];
    return [...new Set([...bareRefs.localBranches, ...bareRefs.remoteBranches])];
  }, [bareRefs]);

  if (!open) return null;

  const openFileTab = (relPath: string) => {
    if (!activeWorkspaceSlug || !selectedProject) return;
    const qs = new URLSearchParams({
      root: selectedProject,
      path: relPath,
      ...(browseRef ? { ref: browseRef } : {}),
    }).toString();
    const id = addTab(`/${activeWorkspaceSlug}/file?${qs}`, "");
    if (id) setActiveTab(id);
  };

  const handleAddFolder = async () => {
    const res = await window.desktopAPI.forkWorkbench.addProjectDir();
    if (res.ok && res.path) {
      setShowAllSources(true);
      await loadAllSources();
      bumpSourcesVersion();
      setSelectedProject(res.path);
    }
  };

  const handleFetch = async () => {
    if (!selectedProject || fetching) return;
    setFetching(true);
    try {
      const res = await window.desktopAPI.forkWorkbench.fetchRepo(selectedProject);
      if (res.ok) {
        toast.success("Fetched latest git refs");
        bumpSourcesVersion();
        setTreeVersion((v) => v + 1);
      } else {
        toast.error(res.error || "Git fetch failed");
      }
    } finally {
      setFetching(false);
    }
  };

  const handleSelectSource = (value: string) => {
    if (value === SHOW_ALL_SENTINEL) {
      setShowAllSources(true);
      void loadAllSources();
      return;
    }
    if (value === SCOPE_TO_PROJECT_SENTINEL) {
      setShowAllSources(false);
      if (projectSources[0]) {
        setSelectedProject(projectSources[0].path);
      }
      return;
    }
    setSelectedProject(value);
    setSearchQuery("");
  };

  const badge = sourceBadgeLabel(activeSource);
  const projectPathSet = new Set(projectSources.map((p) => p.path));
  const otherWorktrees = allSources.filter(
    (p) => p.source === "worktree" && !projectPathSet.has(p.path),
  );
  const otherLocal = allSources.filter(
    (p) => (p.source === "projects" || p.source === "custom") && !projectPathSet.has(p.path),
  );
  const otherBare = allSources.filter(
    (p) => p.source === "bare" && !projectPathSet.has(p.path),
  );

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-l border-border bg-card">
      {/* Header showing the active Multica project */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="truncate text-xs font-semibold text-foreground"
            title={activeProjectTitle || "Project Files"}
          >
            {activeProjectTitle || "Project Files"}
          </span>
          {badge && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {badge}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {activeSource?.isGitRepo && (
            <button
              type="button"
              onClick={() => void handleFetch()}
              disabled={fetching}
              className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
              title="Git fetch latest branches & commits"
            >
              <Download className={cn("size-3", fetching && "animate-pulse")} />
            </button>
          )}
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
              bumpSourcesVersion();
              if (showAllSources) void loadAllSources();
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

      {/* Scoped source selector + optional bare-git branch picker + search */}
      <div className="space-y-1.5 border-b border-border p-2">
        <select
          value={selectedProject}
          onChange={(e) => handleSelectSource(e.target.value)}
          className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-primary/50"
        >
          {!selectedProject && (
            <option value="">
              {projectSourcesLoading ? "Resolving project repo…" : "No repo matched"}
            </option>
          )}
          {projectSources.length > 0 && (
            <optgroup label={activeProjectTitle || "Active Project"}>
              {projectSources.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.name}
                  {p.branch ? ` (${p.branch})` : ""}
                </option>
              ))}
            </optgroup>
          )}
          {showAllSources ? (
            <>
              {otherWorktrees.length > 0 && (
                <optgroup label="Other Agent Worktrees">
                  {otherWorktrees.map((p) => (
                    <option key={p.path} value={p.path}>
                      {p.name}
                      {p.branch ? ` (${p.branch})` : ""}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherLocal.length > 0 && (
                <optgroup label="Other Local Projects">
                  {otherLocal.map((p) => (
                    <option key={p.path} value={p.path}>
                      {p.name}
                      {p.branch ? ` (${p.branch})` : ""}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherBare.length > 0 && (
                <optgroup label="Other Git Caches">
                  {otherBare.map((p) => (
                    <option key={p.path} value={p.path}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {projectSources.length > 0 && (
                <option value={SCOPE_TO_PROJECT_SENTINEL}>
                  ↩ Scope back to {activeProjectTitle || "active project"}
                </option>
              )}
            </>
          ) : (
            <option value={SHOW_ALL_SENTINEL}>Show all local folders…</option>
          )}
        </select>

        {isBare && bareBranchOptions.length > 0 && (
          <div className="flex items-center gap-1.5">
            <GitBranch className="size-3 shrink-0 text-muted-foreground" />
            <select
              value={browseRef}
              onChange={(e) => setSelectedRef(e.target.value)}
              className="h-6 min-w-0 flex-1 rounded-md border border-border bg-muted/40 px-1.5 font-mono text-[11px] text-foreground outline-none focus:border-primary/50"
              title="Browse branch in Git cache"
            >
              {bareBranchOptions.map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
            </select>
          </div>
        )}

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
        {projectSourcesLoading && !selectedProject ? (
          <p className="p-3 text-xs text-muted-foreground">Resolving project repository…</p>
        ) : !selectedProject ? (
          <div className="space-y-2 p-3 text-xs text-muted-foreground">
            <p>
              No local checkout or Git cache found yet for{" "}
              <span className="font-medium text-foreground">
                {activeProjectTitle || "this project"}
              </span>
              .
            </p>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => void handleAddFolder()}
                className="rounded-md border border-border bg-background px-2 py-1 text-left text-[11px] font-medium text-foreground hover:bg-muted"
              >
                + Add local folder…
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAllSources(true);
                  void loadAllSources();
                }}
                className="rounded-md border border-border bg-background px-2 py-1 text-left text-[11px] font-medium text-foreground hover:bg-muted"
              >
                Browse all folders →
              </button>
            </div>
          </div>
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
            key={`${selectedProject}:${browseRef}:${treeVersion}`}
            projectRoot={selectedProject}
            relPath=""
            gitRef={browseRef || undefined}
            depth={0}
            onOpenFile={openFileTab}
          />
        )}
      </div>
    </aside>
  );
}
