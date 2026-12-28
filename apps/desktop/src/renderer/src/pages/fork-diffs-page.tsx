// Fork-only Local & Worktree Git Diffs viewer page for Multica Desktop (Orca-style).
// Discovers both active Multica agent worktrees AND local projects, supports:
//   - Working tree (staged + unstaged + untracked)
//   - Branch vs base (pick ANY local or origin/* branch against ANY base!)
//   - Commit (inspect any of the last 25 commits)
//   - Split / Unified view, filename filter, Copy Patch, Open in Editor

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Copy,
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
  ForkProjectEntry,
} from "@shared/fork-workbench";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";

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

const STATUS_BADGE: Record<ForkGitDiffFile["status"], string> = {
  M: "text-warning",
  A: "text-success",
  D: "text-destructive",
  R: "text-primary",
  "?": "text-success",
};

export function ForkDiffsPage() {
  const selectedProject = useForkWorkbenchStore((s) => s.selectedProjectPath);
  const setSelectedProject = useForkWorkbenchStore((s) => s.setSelectedProjectPath);

  const [projects, setProjects] = useState<ForkProjectEntry[]>([]);
  const [refs, setRefs] = useState<ForkGitRefsResult | null>(null);
  const [mode, setMode] = useState<ForkGitDiffMode>("working");
  const [baseRef, setBaseRef] = useState("");
  const [headRef, setHeadRef] = useState("");
  const [viewMode, setViewMode] = useState<"split" | "unified">("split");
  const [diffResult, setDiffResult] = useState<ForkGitDiffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const [selectedPath, setSelectedPath] = useState("");
  const [defaultOpenerId, setDefaultOpenerId] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    const list = (await window.desktopAPI.forkWorkbench.listProjects()).filter((p) => p.isGitRepo);
    setProjects(list);
    const current = useForkWorkbenchStore.getState().selectedProjectPath;
    if (!current || !list.some((p) => p.path === current)) {
      const first = list[0]?.path || "";
      if (first) setSelectedProject(first);
    }
  }, [setSelectedProject]);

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
    if (!selectedProject) return;
    setBaseRef("");
    setHeadRef("");
    void window.desktopAPI.forkWorkbench.listGitRefs(selectedProject).then((r) => {
      setRefs(r);
      if (r.ok) {
        setBaseRef(r.defaultBase);
        setHeadRef("HEAD");
      }
    });
  }, [selectedProject]);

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

  useEffect(() => {
    void loadDiff();
  }, [loadDiff]);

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
      await loadProjects();
      setSelectedProject(res.path);
    }
  };

  const worktrees = projects.filter((p) => p.source === "worktree");
  const repos = projects.filter((p) => p.source !== "worktree");
  const allBranches = useMemo(
    () => [...new Set(["HEAD", ...(refs?.localBranches ?? []), ...(refs?.remoteBranches ?? [])])],
    [refs],
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Top toolbar */}
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <GitBranch className="size-4 text-muted-foreground" />
        <select
          value={selectedProject}
          onChange={(e) => setSelectedProject(e.target.value)}
          className="h-7 max-w-xs rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground outline-none focus:border-primary/50"
        >
          {worktrees.length > 0 && (
            <optgroup label="Active Agent Worktrees">
              {worktrees.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.name} ({p.branch || "detached"})
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Local Projects">
            {repos.map((p) => (
              <option key={p.path} value={p.path}>
                {p.name} ({p.branch || "detached"})
              </option>
            ))}
          </optgroup>
        </select>

        <button
          type="button"
          onClick={() => void handleAddFolder()}
          className="flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          title="Add local git folder"
        >
          <FolderPlus className="size-3.5" />
        </button>

        {/* Mode toggle: Working tree / Branch / Commit */}
        <div className="flex items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs">
          {(["working", "branch", "commit"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                if (m === "commit" && refs?.recentCommits[0] && (!headRef || headRef === "HEAD")) {
                  setHeadRef(refs.recentCommits[0].sha);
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
              onChange={(e) => setBaseRef(e.target.value)}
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
              value={headRef || "HEAD"}
              onChange={(e) => setHeadRef(e.target.value)}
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
            onChange={(e) => setHeadRef(e.target.value)}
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
              void loadProjects();
              void loadDiff();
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
            {loading && !diffResult ? (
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
                {mode === "working" && (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMode("branch");
                        const otherBranch = refs?.remoteBranches.find(
                          (b) => b !== refs.defaultBase && !b.endsWith(`/${refs.currentBranch}`),
                        );
                        if (otherBranch) setHeadRef(otherBranch);
                      }}
                      className="rounded-md border border-border bg-background px-2 py-1 text-left text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      Compare another branch →
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode("commit");
                        if (refs?.recentCommits[0]) setHeadRef(refs.recentCommits[0].sha);
                      }}
                      className="rounded-md border border-border bg-background px-2 py-1 text-left text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      Inspect latest commit →
                    </button>
                  </div>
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
              <p>Select a changed file, worktree, branch, or commit to inspect diffs.</p>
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
                  {defaultOpenerId && selectedProject && (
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
