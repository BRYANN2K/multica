// Fork-only Project-Scoped Git Diffs viewer page for Multica Desktop (Orca-style).
// Automatically follows the active Multica project (Local checkout, active agent
// worktrees of that project, or Multica's local bare Git cache for K3s projects),
// with 1-click Fetch and smart non-empty default mode (Working tree / Branch / Commit).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  GitBranch,
  RefreshCw,
  Search,
} from "@multica/ui/icons";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import type {
  ForkGitDiffFile,
  ForkGitDiffMode,
  ForkGitDiffResult,
  ForkGitRefsResult,
} from "@shared/fork-workbench";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";

const SHOW_ALL_SENTINEL = "__fork_diffs_show_all__";
const SCOPE_TO_PROJECT_SENTINEL = "__fork_diffs_scope_project__";

interface ParsedDiffLine {
  kind: "hunk" | "add" | "del" | "context" | "meta";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

interface SplitRow {
  hunk?: string;
  left?: ParsedDiffLine;
  right?: ParsedDiffLine;
}

function parsePatchLines(patch: string): ParsedDiffLine[] {
  const out: ParsedDiffLine[] = [];
  let oldNum = 0;
  let newNum = 0;
  for (const raw of patch.split("\n")) {
    if (
      raw.startsWith("diff --git") ||
      raw.startsWith("index ") ||
      raw.startsWith("--- ") ||
      raw.startsWith("+++ ") ||
      raw.startsWith("new file mode") ||
      raw.startsWith("deleted file mode")
    ) {
      continue;
    }
    if (raw.startsWith("@@")) {
      const m = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        oldNum = Number(m[1]);
        newNum = Number(m[2]);
      }
      out.push({ kind: "hunk", oldLine: null, newLine: null, text: raw });
      continue;
    }
    if (raw.startsWith("+")) {
      out.push({ kind: "add", oldLine: null, newLine: newNum++, text: raw.slice(1) });
    } else if (raw.startsWith("-")) {
      out.push({ kind: "del", oldLine: oldNum++, newLine: null, text: raw.slice(1) });
    } else if (raw.startsWith(" ")) {
      out.push({ kind: "context", oldLine: oldNum++, newLine: newNum++, text: raw.slice(1) });
    }
  }
  return out;
}

function toSplitRows(lines: ParsedDiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (line.kind === "hunk") {
      rows.push({ hunk: line.text });
      i += 1;
    } else if (line.kind === "del" || line.kind === "add") {
      const start = i;
      while (lines[i]?.kind === "del") i += 1;
      const mid = i;
      while (lines[i]?.kind === "add") i += 1;
      const count = Math.max(mid - start, i - mid);
      for (let k = 0; k < count; k += 1) {
        rows.push({
          left: start + k < mid ? lines[start + k] : undefined,
          right: mid + k < i ? lines[mid + k] : undefined,
        });
      }
    } else {
      rows.push({ left: line, right: line });
      i += 1;
    }
  }
  return rows;
}

function pickFeatureBranch(refs: ForkGitRefsResult): string | null {
  const baseNorm = refs.defaultBase.replace(/^origin\//, "");
  const isBase = (b: string) => {
    const norm = b.replace(/^origin\//, "");
    return norm === baseNorm || norm === "HEAD";
  };
  const candidates = [...refs.localBranches, ...refs.remoteBranches];
  return candidates.find((b) => !isBase(b)) ?? null;
}

const STATUS_BADGE: Record<ForkGitDiffFile["status"], string> = {
  M: "text-warning",
  A: "text-success",
  D: "text-destructive",
  R: "text-primary",
  "?": "text-success",
};

export function ForkDiffsPage() {
  const activeProjectTitle = useForkWorkbenchStore((s) => s.activeMulticaProjectTitle);
  const projectSources = useForkWorkbenchStore((s) => s.projectSources);
  const projectSourcesLoading = useForkWorkbenchStore((s) => s.projectSourcesLoading);
  const allSources = useForkWorkbenchStore((s) => s.allSources);
  const setAllSources = useForkWorkbenchStore((s) => s.setAllSources);
  const showAllSources = useForkWorkbenchStore((s) => s.showAllSources);
  const setShowAllSources = useForkWorkbenchStore((s) => s.setShowAllSources);
  const selectedProject = useForkWorkbenchStore((s) => s.selectedProjectPath);
  const setSelectedProject = useForkWorkbenchStore((s) => s.setSelectedProjectPath);
  const bumpSourcesVersion = useForkWorkbenchStore((s) => s.bumpSourcesVersion);

  const [refs, setRefs] = useState<ForkGitRefsResult | null>(null);
  const [mode, setMode] = useState<ForkGitDiffMode>("working");
  const [baseRef, setBaseRef] = useState("");
  const [headRef, setHeadRef] = useState("");
  const [viewMode, setViewMode] = useState<"split" | "unified">("split");
  const [diffResult, setDiffResult] = useState<ForkGitDiffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [filter, setFilter] = useState("");
  const [selectedPath, setSelectedPath] = useState("");
  const [defaultOpenerId, setDefaultOpenerId] = useState<string | null>(null);

  // Track which project path we have already auto-initialized a smart default mode for,
  // so manual user switches between Working / Branch / Commit are never overridden.
  const initTokenRef = useRef(0);
  const manualModeRef = useRef(false);

  const loadAllSources = useCallback(async () => {
    try {
      const list = await window.desktopAPI.forkWorkbench.listProjects();
      setAllSources(list);
    } catch {
      // ignore
    }
  }, [setAllSources]);

  useEffect(() => {
    if (showAllSources) void loadAllSources();
  }, [showAllSources, loadAllSources]);

  useEffect(() => {
    void window.desktopAPI
      .listLocalFileOpeners()
      .then((res) => {
        const preferred = res.openers.find((o) => o.kind === "editor") ?? res.openers[0];
        if (preferred) setDefaultOpenerId(preferred.id);
      })
      .catch(() => {});
  }, []);

  const gitProjectSources = useMemo(
    () => projectSources.filter((p) => p.isGitRepo),
    [projectSources],
  );
  const activeSource = useMemo(
    () =>
      projectSources.find((p) => p.path === selectedProject) ??
      allSources.find((p) => p.path === selectedProject) ??
      null,
    [projectSources, allSources, selectedProject],
  );
  const isBare = Boolean(activeSource?.isBare || activeSource?.source === "bare");

  // Smart initialization whenever the selected source changes:
  // Never land on a blank "No changes in working tree" screen when we have
  // a real branch diff or recent commit ready to show!
  const initializeSource = useCallback(async (projectPath: string, bare: boolean) => {
    const token = ++initTokenRef.current;
    manualModeRef.current = false;
    setLoading(true);
    setDiffResult(null);
    setFilter("");

    try {
      const r = await window.desktopAPI.forkWorkbench.listGitRefs(projectPath);
      if (token !== initTokenRef.current) return;
      setRefs(r);
      if (!r.ok) {
        setLoading(false);
        return;
      }

      const defaultBase = r.defaultBase || "main";
      const featureBranch = pickFeatureBranch(r);
      const latestCommit = r.recentCommits[0]?.sha || "HEAD";

      // 1. Non-bare repos: check working tree first; if it has dirty files, show them!
      if (!bare) {
        const workingDiff = await window.desktopAPI.forkWorkbench.getGitDiff(
          projectPath,
          "working",
        );
        if (token !== initTokenRef.current) return;
        if (workingDiff.ok && workingDiff.files.length > 0) {
          setMode("working");
          setBaseRef(defaultBase);
          setHeadRef("HEAD");
          setDiffResult(workingDiff);
          setSelectedPath(workingDiff.files[0]?.path ?? "");
          return;
        }
      }

      // 2. Try branch diff (current non-base branch or latest feature branch vs defaultBase)
      const branchHead =
        !bare &&
        r.currentBranch &&
        r.currentBranch !== "HEAD" &&
        r.currentBranch !== defaultBase.replace(/^origin\//, "")
          ? "HEAD"
          : featureBranch;

      if (branchHead) {
        const branchDiff = await window.desktopAPI.forkWorkbench.getGitDiff(
          projectPath,
          "branch",
          defaultBase,
          branchHead,
        );
        if (token !== initTokenRef.current) return;
        if (branchDiff.ok && branchDiff.files.length > 0) {
          setMode("branch");
          setBaseRef(defaultBase);
          setHeadRef(branchHead);
          setDiffResult(branchDiff);
          setSelectedPath(branchDiff.files[0]?.path ?? "");
          return;
        }
      }

      // 3. Fall back to latest commit so the user immediately sees real diffs
      const commitDiff = await window.desktopAPI.forkWorkbench.getGitDiff(
        projectPath,
        "commit",
        undefined,
        latestCommit,
      );
      if (token !== initTokenRef.current) return;
      setMode("commit");
      setBaseRef(defaultBase);
      setHeadRef(latestCommit);
      setDiffResult(commitDiff);
      setSelectedPath(commitDiff.files[0]?.path ?? "");
    } finally {
      if (token === initTokenRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedProject) {
      setRefs(null);
      setDiffResult(null);
      return;
    }
    void initializeSource(selectedProject, isBare);
  }, [selectedProject, isBare, initializeSource]);

  const loadDiff = useCallback(async () => {
    if (!selectedProject) return;
    setLoading(true);
    try {
      const res = await window.desktopAPI.forkWorkbench.getGitDiff(
        selectedProject,
        mode,
        mode === "branch" ? baseRef || undefined : undefined,
        mode === "working" ? undefined : headRef || "HEAD",
      );
      setDiffResult(res);
      setSelectedPath((prev) =>
        prev && res.files.some((f) => f.path === prev) ? prev : (res.files[0]?.path ?? ""),
      );
    } finally {
      setLoading(false);
    }
  }, [selectedProject, mode, baseRef, headRef]);

  // Only trigger reactive diff fetch when the user manually changed mode / baseRef / headRef
  useEffect(() => {
    if (!manualModeRef.current || !selectedProject) return;
    void loadDiff();
  }, [loadDiff, selectedProject]);

  const filteredFiles = useMemo(() => {
    const term = filter.trim().toLowerCase();
    const list = diffResult?.files ?? [];
    if (!term) return list;
    return list.filter((f) => f.path.toLowerCase().includes(term));
  }, [diffResult, filter]);

  const activeFile =
    filteredFiles.find((f) => f.path === selectedPath) ?? filteredFiles[0] ?? null;

  const parsedLines = useMemo(
    () => (activeFile?.patch ? parsePatchLines(activeFile.patch) : []),
    [activeFile],
  );
  const splitRows = useMemo(
    () => (viewMode === "split" ? toSplitRows(parsedLines) : []),
    [viewMode, parsedLines],
  );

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
        await initializeSource(selectedProject, isBare);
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
      if (gitProjectSources[0]) {
        setSelectedProject(gitProjectSources[0].path);
      }
      return;
    }
    setSelectedProject(value);
  };

  const availableModes: ForkGitDiffMode[] = isBare
    ? ["branch", "commit"]
    : ["working", "branch", "commit"];

  const allBranches = useMemo(
    () => [
      ...new Set([
        ...(isBare ? [] : ["HEAD"]),
        ...(refs?.localBranches ?? []),
        ...(refs?.remoteBranches ?? []),
      ]),
    ],
    [refs, isBare],
  );

  const projectPathSet = new Set(gitProjectSources.map((p) => p.path));
  const otherGitSources = allSources.filter(
    (p) => p.isGitRepo && !projectPathSet.has(p.path),
  );
  const otherWorktrees = otherGitSources.filter((p) => p.source === "worktree");
  const otherRepos = otherGitSources.filter((p) => p.source !== "worktree");

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Top toolbar */}
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <GitBranch className="size-4 text-muted-foreground" />
          {activeProjectTitle && (
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-foreground">
              {activeProjectTitle}
            </span>
          )}
        </div>

        <select
          value={selectedProject}
          onChange={(e) => handleSelectSource(e.target.value)}
          className="h-7 max-w-xs rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground outline-none focus:border-primary/50"
        >
          {!selectedProject && (
            <option value="">
              {projectSourcesLoading ? "Resolving repo…" : "No repo matched"}
            </option>
          )}
          {gitProjectSources.length > 0 && (
            <optgroup label={activeProjectTitle || "Active Project"}>
              {gitProjectSources.map((p) => (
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
              {otherRepos.length > 0 && (
                <optgroup label="Other Repositories">
                  {otherRepos.map((p) => (
                    <option key={p.path} value={p.path}>
                      {p.name}
                      {p.branch ? ` (${p.branch})` : ""}
                    </option>
                  ))}
                </optgroup>
              )}
              {gitProjectSources.length > 0 && (
                <option value={SCOPE_TO_PROJECT_SENTINEL}>
                  ↩ Scope back to {activeProjectTitle || "active project"}
                </option>
              )}
            </>
          ) : (
            <option value={SHOW_ALL_SENTINEL}>Show all repositories…</option>
          )}
        </select>

        {selectedProject && (
          <button
            type="button"
            onClick={() => void handleFetch()}
            disabled={fetching}
            className="flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            title="Git fetch latest branches & commits"
          >
            <Download className={cn("size-3", fetching && "animate-pulse")} />
            <span>Fetch</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleAddFolder()}
          className="flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          title="Add local git folder"
        >
          <FolderPlus className="size-3.5" />
        </button>

        {/* Mode toggle: Working tree (non-bare only) / Branch / Commit */}
        <div className="flex items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs">
          {availableModes.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                manualModeRef.current = true;
                setMode(m);
                if (m === "commit" && refs?.recentCommits[0] && (!headRef || headRef === "HEAD")) {
                  setHeadRef(refs.recentCommits[0].sha);
                } else if (m === "branch" && refs?.ok) {
                  if (!baseRef) setBaseRef(refs.defaultBase);
                  if (!headRef || refs.recentCommits.some((c) => c.sha === headRef)) {
                    setHeadRef(pickFeatureBranch(refs) || allBranches[0] || "HEAD");
                  }
                }
              }}
              className={cn(
                "rounded px-2 py-0.5 font-medium transition-colors",
                mode === m
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {m === "working" ? "Working tree" : m === "branch" ? "Branch" : "Commit"}
            </button>
          ))}
        </div>

        {/* Branch selectors */}
        {mode === "branch" && refs?.ok && (
          <div className="flex items-center gap-1 text-xs">
            <select
              value={baseRef || refs.defaultBase}
              onChange={(e) => {
                manualModeRef.current = true;
                setBaseRef(e.target.value);
              }}
              className="h-7 max-w-44 rounded-md border border-border bg-card px-1.5 font-mono text-[11px] text-foreground outline-none"
              title="Base branch"
            >
              {allBranches.map((b) => (
                <option key={`base-${b}`} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground">←</span>
            <select
              value={headRef || allBranches[0] || "HEAD"}
              onChange={(e) => {
                manualModeRef.current = true;
                setHeadRef(e.target.value);
              }}
              className="h-7 max-w-52 rounded-md border border-border bg-card px-1.5 font-mono text-[11px] text-foreground outline-none"
              title="Compare branch (local or origin/*)"
            >
              {allBranches.map((b) => (
                <option key={`head-${b}`} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Commit selector */}
        {mode === "commit" && refs?.ok && (
          <select
            value={headRef || refs.recentCommits[0]?.sha || "HEAD"}
            onChange={(e) => {
              manualModeRef.current = true;
              setHeadRef(e.target.value);
            }}
            className="h-7 max-w-72 rounded-md border border-border bg-card px-2 font-mono text-[11px] text-foreground outline-none"
          >
            {refs.recentCommits.map((c) => (
              <option key={c.sha} value={c.sha}>
                {c.shortSha} · {c.subject.slice(0, 50)} ({c.relativeDate})
              </option>
            ))}
          </select>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("split")}
              className={cn(
                "rounded px-2 py-0.5 font-medium",
                viewMode === "split"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Split
            </button>
            <button
              type="button"
              onClick={() => setViewMode("unified")}
              className={cn(
                "rounded px-2 py-0.5 font-medium",
                viewMode === "unified"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Unified
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              bumpSourcesVersion();
              if (manualModeRef.current) {
                void loadDiff();
              } else if (selectedProject) {
                void initializeSource(selectedProject, isBare);
              }
            }}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Refresh diffs"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Changed files sidebar + diff viewport */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-72 shrink-0 flex-col border-r border-border bg-card/40">
          <div className="border-b border-border p-2">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`Filter ${diffResult?.files.length ?? 0} changed files…`}
                className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-2 text-xs outline-none focus:border-primary/50"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto py-1">
            {!selectedProject ? (
              <div className="space-y-2 p-3 text-xs text-muted-foreground">
                <p>
                  No repository matched for{" "}
                  <span className="font-medium text-foreground">
                    {activeProjectTitle || "this project"}
                  </span>
                  .
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowAllSources(true);
                    void loadAllSources();
                  }}
                  className="rounded-md border border-border bg-background px-2 py-1 text-left text-[11px] font-medium text-foreground hover:bg-muted"
                >
                  Show all repositories →
                </button>
              </div>
            ) : loading && !diffResult ? (
              <p className="p-3 text-xs text-muted-foreground">Loading git diff…</p>
            ) : diffResult && !diffResult.ok ? (
              <p className="p-3 text-xs text-destructive">{diffResult.error}</p>
            ) : filteredFiles.length === 0 ? (
              <div className="space-y-2 p-3 text-xs text-muted-foreground">
                <p>
                  No changes in{" "}
                  {mode === "working"
                    ? "working tree (repo is clean)."
                    : mode === "branch"
                      ? `${diffResult?.baseRef} ← ${diffResult?.headRef}.`
                      : "selected commit."}
                </p>
                {mode !== "commit" && refs?.recentCommits[0] && (
                  <button
                    type="button"
                    onClick={() => {
                      manualModeRef.current = true;
                      setMode("commit");
                      setHeadRef(refs.recentCommits[0]!.sha);
                    }}
                    className="rounded-md border border-border bg-background px-2 py-1 text-left text-[11px] font-medium text-foreground hover:bg-muted"
                  >
                    Inspect latest commit →
                  </button>
                )}
              </div>
            ) : (
              filteredFiles.map((file) => {
                const isSelected = activeFile?.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    className={cn(
                      "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors",
                      isSelected
                        ? "bg-primary/15 text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "w-3 shrink-0 font-mono text-[11px] font-bold",
                        STATUS_BADGE[file.status],
                      )}
                    >
                      {file.status}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                      {file.path}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums">
                      <span className="text-success">+{file.additions}</span>{" "}
                      <span className="text-destructive">−{file.deletions}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!activeFile ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
              <GitBranch className="size-8 opacity-40" />
              <p>Select a changed file, branch, or commit to inspect diffs.</p>
            </div>
          ) : (
            <>
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-muted/20 px-3 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <span className={cn("font-mono font-bold", STATUS_BADGE[activeFile.status])}>
                    {activeFile.status}
                  </span>
                  <span className="truncate font-mono text-foreground">{activeFile.path}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums">
                    <span className="text-success">+{activeFile.additions}</span>{" "}
                    <span className="text-destructive">−{activeFile.deletions}</span>
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(activeFile.patch).then((ok) => {
                        if (ok) toast.success("Copied patch");
                      })
                    }
                    className="flex h-6 items-center gap-1 rounded border border-border px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Copy className="size-3" />
                    Patch
                  </button>
                  {!isBare && defaultOpenerId && selectedProject && (
                    <button
                      type="button"
                      onClick={() =>
                        void window.desktopAPI.openLocalFile(
                          `${selectedProject}/${activeFile.path}`,
                          defaultOpenerId,
                        )
                      }
                      className="flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      <ExternalLink className="size-3" />
                      Open
                    </button>
                  )}
                </div>
              </div>

              {activeFile.binary ? (
                <div className="p-4 text-xs text-muted-foreground">Binary file changed.</div>
              ) : viewMode === "unified" ? (
                <div className="flex-1 overflow-auto font-mono text-xs leading-5">
                  <table className="w-full border-collapse">
                    <tbody>
                      {parsedLines.map((line, idx) =>
                        line.kind === "hunk" ? (
                          <tr key={idx} className="bg-muted/50 text-muted-foreground">
                            <td colSpan={3} className="px-3 py-0.5 text-[11px]">
                              {line.text}
                            </td>
                          </tr>
                        ) : (
                          <tr
                            key={idx}
                            className={cn(
                              line.kind === "add" && "bg-success/10",
                              line.kind === "del" && "bg-destructive/10",
                            )}
                          >
                            <td className="w-10 select-none border-r border-border/40 px-2 text-right text-[11px] text-muted-foreground/60 tabular-nums">
                              {line.oldLine ?? ""}
                            </td>
                            <td className="w-10 select-none border-r border-border/40 px-2 text-right text-[11px] text-muted-foreground/60 tabular-nums">
                              {line.newLine ?? ""}
                            </td>
                            <td className="whitespace-pre px-2.5 text-foreground">
                              <span
                                className={cn(
                                  "mr-1.5 inline-block w-3 select-none font-bold",
                                  line.kind === "add" && "text-success",
                                  line.kind === "del" && "text-destructive",
                                )}
                              >
                                {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                              </span>
                              {line.text}
                            </td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="flex-1 overflow-auto font-mono text-xs leading-5">
                  <table className="w-full table-fixed border-collapse">
                    <tbody>
                      {splitRows.map((row, idx) =>
                        row.hunk ? (
                          <tr key={idx} className="bg-muted/50 text-muted-foreground">
                            <td colSpan={4} className="px-3 py-0.5 text-[11px]">
                              {row.hunk}
                            </td>
                          </tr>
                        ) : (
                          <tr key={idx} className="border-b border-border/20">
                            <td
                              className={cn(
                                "w-10 select-none border-r border-border/40 px-2 text-right text-[11px] text-muted-foreground/60 tabular-nums",
                                row.left?.kind === "del" && "bg-destructive/15",
                              )}
                            >
                              {row.left?.oldLine ?? ""}
                            </td>
                            <td
                              className={cn(
                                "w-1/2 overflow-x-auto whitespace-pre border-r border-border px-2 text-foreground",
                                row.left?.kind === "del" && "bg-destructive/10",
                              )}
                            >
                              {row.left?.text ?? ""}
                            </td>
                            <td
                              className={cn(
                                "w-10 select-none border-r border-border/40 px-2 text-right text-[11px] text-muted-foreground/60 tabular-nums",
                                row.right?.kind === "add" && "bg-success/15",
                              )}
                            >
                              {row.right?.newLine ?? ""}
                            </td>
                            <td
                              className={cn(
                                "w-1/2 overflow-x-auto whitespace-pre px-2 text-foreground",
                                row.right?.kind === "add" && "bg-success/10",
                              )}
                            >
                              {row.right?.text ?? ""}
                            </td>
                          </tr>
                        ),
                      )}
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
