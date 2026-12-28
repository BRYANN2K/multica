// Fork-only read-only Project File Explorer page for Multica Desktop (Orca-style).
// Lets Bryan pick any local project checkout, browse the directory tree, search
// files by name, inspect code with line numbers, copy path, or open in his editor.

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  File,
  FileCode,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Search,
} from "@multica/ui/icons";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import type {
  ForkDirEntry,
  ForkFileReadResult,
  ForkProjectEntry,
} from "@shared/fork-workbench";

const STORAGE_PROJECT_KEY = "multica_fork_selected_project";

function TreeBranch({
  projectRoot,
  relPath,
  depth,
  selectedFile,
  onSelectFile,
}: {
  projectRoot: string;
  relPath: string;
  depth: number;
  selectedFile: string;
  onSelectFile: (relPath: string) => void;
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
        style={{ paddingLeft: `${depth * 14 + 12}px` }}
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
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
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
                <TreeBranch
                  projectRoot={projectRoot}
                  relPath={entry.relativePath}
                  depth={depth + 1}
                  selectedFile={selectedFile}
                  onSelectFile={onSelectFile}
                />
              )}
            </div>
          );
        }
        const isSelected = selectedFile === entry.relativePath;
        return (
          <button
            key={entry.relativePath}
            type="button"
            onClick={() => onSelectFile(entry.relativePath)}
            className={cn(
              "flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs transition-colors",
              isSelected
                ? "bg-primary/15 font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
            style={{ paddingLeft: `${depth * 14 + 22}px` }}
          >
            <File className="size-3.5 shrink-0 opacity-70" />
            <span className="truncate">{entry.name}</span>
          </button>
        );
      })}
    </>
  );
}

export function ForkFilesPage() {
  const [projects, setProjects] = useState<ForkProjectEntry[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>(
    () => window.localStorage.getItem(STORAGE_PROJECT_KEY) || "",
  );
  const [treeVersion, setTreeVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState("");
  const [fileData, setFileData] = useState<ForkFileReadResult | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [defaultOpenerId, setDefaultOpenerId] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    const list = await window.desktopAPI.forkWorkbench.listProjects();
    setProjects(list);
    setSelectedProject((current) => {
      if (current && list.some((p) => p.path === current)) return current;
      const first = list[0]?.path || "";
      if (first) window.localStorage.setItem(STORAGE_PROJECT_KEY, first);
      return first;
    });
  }, []);

  useEffect(() => {
    void loadProjects();
    void window.desktopAPI
      .listLocalFileOpeners()
      .then((res) => {
        const preferred = res.openers.find((o) => o.kind === "editor") ?? res.openers[0];
        if (preferred) setDefaultOpenerId(preferred.id);
      })
      .catch(() => {});
  }, [loadProjects]);

  useEffect(() => {
    if (!selectedProject || !searchQuery.trim()) {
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
  }, [selectedProject, searchQuery]);

  const handleSelectProject = (path: string) => {
    setSelectedProject(path);
    window.localStorage.setItem(STORAGE_PROJECT_KEY, path);
    setSelectedFile("");
    setFileData(null);
    setSearchQuery("");
  };

  const handleAddFolder = async () => {
    const res = await window.desktopAPI.forkWorkbench.addProjectDir();
    if (res.ok && res.path) {
      await loadProjects();
      handleSelectProject(res.path);
    }
  };

  const handleSelectFile = useCallback(
    async (relPath: string) => {
      if (!selectedProject) return;
      setSelectedFile(relPath);
      setLoadingFile(true);
      try {
        const res = await window.desktopAPI.forkWorkbench.readFile(selectedProject, relPath);
        setFileData(res);
      } finally {
        setLoadingFile(false);
      }
    },
    [selectedProject],
  );

  const handleOpenInEditor = () => {
    if (!fileData?.fullPath || !defaultOpenerId) return;
    void window.desktopAPI.openLocalFile(fileData.fullPath, defaultOpenerId).then((res) => {
      if (!res.ok) toast.error("Could not open file in editor");
    });
  };

  const lines = fileData?.ok && !fileData.binary ? fileData.content.split("\n") : [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Top toolbar */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <FileCode className="size-4 text-muted-foreground" />
        <select
          value={selectedProject}
          onChange={(e) => handleSelectProject(e.target.value)}
          className="h-7 max-w-xs rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground outline-none focus:border-primary/50"
        >
          {projects.map((p) => (
            <option key={p.path} value={p.path}>
              {p.name}
              {p.branch ? ` (${p.branch})` : ""}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => void handleAddFolder()}
          className="flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          title="Add local project folder"
        >
          <FolderPlus className="size-3.5" />
          Folder
        </button>

        <div className="relative ml-2 flex min-w-0 max-w-sm flex-1 items-center">
          <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter files by name…"
            className="h-7 w-full rounded-md border border-border bg-muted/40 pl-7 pr-2 text-xs text-foreground outline-none focus:border-primary/50 focus:bg-background"
          />
        </div>

        <button
          type="button"
          onClick={() => {
            void loadProjects();
            setTreeVersion((v) => v + 1);
            if (selectedFile) void handleSelectFile(selectedFile);
          }}
          className="ml-auto flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          title="Refresh"
        >
          <RefreshCw className="size-3.5" />
        </button>
      </div>

      {/* Main split: File Tree + Read-Only Code Viewer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-72 shrink-0 flex-col border-r border-border bg-card/40">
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
                    onClick={() => void handleSelectFile(rel)}
                    className={cn(
                      "flex w-full items-center gap-1.5 px-3 py-1 text-left font-mono text-[11px]",
                      selectedFile === rel
                        ? "bg-primary/15 text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <File className="size-3 shrink-0 opacity-70" />
                    <span className="truncate">{rel}</span>
                  </button>
                ))
              )
            ) : (
              <TreeBranch
                key={`${selectedProject}:${treeVersion}`}
                projectRoot={selectedProject}
                relPath=""
                depth={0}
                selectedFile={selectedFile}
                onSelectFile={(rel) => void handleSelectFile(rel)}
              />
            )}
          </div>
        </aside>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!selectedFile ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
              <FileCode className="size-8 opacity-40" />
              <p>Select a file to inspect (read-only).</p>
            </div>
          ) : loadingFile ? (
            <div className="p-4 text-xs text-muted-foreground">Loading {selectedFile}…</div>
          ) : !fileData?.ok ? (
            <div className="p-4 text-xs text-destructive">
              Failed to read {selectedFile}: {fileData?.error}
            </div>
          ) : (
            <>
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-muted/20 px-3 text-xs">
                <span className="truncate font-mono text-foreground">{fileData.relativePath}</span>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {fileData.lineCount} lines · {(fileData.size / 1024).toFixed(1)} KB
                    {fileData.truncated ? " (truncated)" : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(fileData.fullPath).then((ok) => {
                        if (ok) toast.success("Copied file path");
                      })
                    }
                    className="flex h-6 items-center gap-1 rounded border border-border px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Copy className="size-3" />
                    Path
                  </button>
                  {defaultOpenerId && (
                    <button
                      type="button"
                      onClick={handleOpenInEditor}
                      className="flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      <ExternalLink className="size-3" />
                      Open in Editor
                    </button>
                  )}
                </div>
              </div>

              {fileData.binary ? (
                <div className="p-4 text-xs text-muted-foreground">
                  Binary file ({(fileData.size / 1024).toFixed(1)} KB) — use Open in Editor to inspect.
                </div>
              ) : (
                <div className="flex-1 overflow-auto font-mono text-xs leading-5">
                  <table className="w-full border-collapse">
                    <tbody>
                      {lines.map((line, idx) => (
                        <tr key={idx} className="hover:bg-muted/30">
                          <td className="w-12 select-none border-r border-border/50 px-2.5 text-right text-[11px] text-muted-foreground/60 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="whitespace-pre px-3 text-foreground">{line}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
