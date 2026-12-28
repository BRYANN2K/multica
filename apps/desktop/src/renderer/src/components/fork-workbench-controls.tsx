// Fork-only top-right Orca-style workbench controls anchored flush to the
// far right edge of Multica Desktop's top bar (Terminal · Browser · Diffs · Files panel).

import { useEffect, useRef, useState } from "react";
import { GitBranch, Globe, PanelRight, Terminal } from "@multica/ui/icons";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { cn } from "@multica/ui/lib/utils";
import type { ForkTerminalTarget } from "@shared/fork-workbench";
import { useTabStore } from "@/stores/tab-store";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";

export function ForkWorkbenchControls() {
  const activeWorkspaceSlug = useTabStore((s) => s.activeWorkspaceSlug);
  const addTab = useTabStore((s) => s.addTab);
  const setActiveTab = useTabStore((s) => s.setActiveTab);

  const filesPanelOpen = useForkWorkbenchStore((s) => s.filesPanelOpen);
  const toggleFilesPanel = useForkWorkbenchStore((s) => s.toggleFilesPanel);
  const activeProjectTitle = useForkWorkbenchStore((s) => s.activeMulticaProjectTitle);
  const selectedProjectPath = useForkWorkbenchStore((s) => s.selectedProjectPath);
  const projectSources = useForkWorkbenchStore((s) => s.projectSources);
  const allSources = useForkWorkbenchStore((s) => s.allSources);

  const [termMenuOpen, setTermMenuOpen] = useState(false);
  const [termTargets, setTermTargets] = useState<ForkTerminalTarget[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [customLabel, setCustomLabel] = useState("");
  const [customCmd, setCustomCmd] = useState("");
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const api = window.desktopAPI?.forkWorkbench;
    if (!api) return;
    const unsubOpen = api.onOpenBrowserTab(({ tabId, url }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      if (!slug) return;
      const query = url ? `?url=${encodeURIComponent(url)}` : "";
      const id = store.addTab(`/${slug}/browser/${tabId}${query}`, "");
      if (id) store.setActiveTab(id);
    });
    const unsubClose = api.onCloseBrowserTab(({ tabId }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      const grp = slug ? store.byWorkspace[slug] : undefined;
      if (!grp) return;
      const match = grp.tabs.find((tab) => tab.url.includes(`/browser/${tabId}`));
      if (match) store.closeTab(match.id);
    });
    const unsubOpenTerm = api.onOpenTerminalTab(({ termId, targetId, title, cwd }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      if (!slug) return;
      const qs = new URLSearchParams({
        target: targetId,
        ...(title ? { title } : {}),
        ...(cwd ? { cwd } : {}),
      }).toString();
      const id = store.addTab(`/${slug}/terminal/${termId}?${qs}`, "");
      if (id) store.setActiveTab(id);
    });
    const unsubCloseTerm = api.onCloseTerminalTab(({ termId }) => {
      const store = useTabStore.getState();
      const slug = store.activeWorkspaceSlug;
      const grp = slug ? store.byWorkspace[slug] : undefined;
      if (!grp) return;
      const match = grp.tabs.find((tab) => tab.url.includes(`/terminal/${termId}`));
      if (match) store.closeTab(match.id);
    });
    return () => {
      unsubOpen();
      unsubClose();
      unsubOpenTerm();
      unsubCloseTerm();
    };
  }, []);

  useEffect(() => {
    if (!termMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setTermMenuOpen(false);
        setShowAddForm(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [termMenuOpen]);

  if (!activeWorkspaceSlug) return null;

  const activeSource =
    projectSources.find((s) => s.path === selectedProjectPath) ??
    allSources.find((s) => s.path === selectedProjectPath) ??
    null;
  const localCwd =
    activeSource && !activeSource.isBare ? activeSource.path : undefined;

  const openPath = (path: string) => {
    const id = addTab(path, "");
    if (id) setActiveTab(id);
  };

  const openBrowser = () => {
    const browserId = `b-${Date.now().toString(36)}`;
    openPath(`/${activeWorkspaceSlug}/browser/${browserId}`);
  };

  const handleToggleTermMenu = async () => {
    const next = !termMenuOpen;
    setTermMenuOpen(next);
    setShowAddForm(false);
    if (next && window.desktopAPI?.forkWorkbench) {
      setLoadingTargets(true);
      try {
        const list = await window.desktopAPI.forkWorkbench.listTerminalTargets();
        setTermTargets(list);
      } finally {
        setLoadingTargets(false);
      }
    }
  };

  const openTerminalForTarget = (target: ForkTerminalTarget) => {
    const termId = `t-${Date.now().toString(36)}`;
    const qs = new URLSearchParams({
      target: target.id,
      title: target.label,
      ...(target.kind === "local" && localCwd ? { cwd: localCwd } : {}),
    }).toString();
    openPath(`/${activeWorkspaceSlug}/terminal/${termId}?${qs}`);
    setTermMenuOpen(false);
  };

  const handleAddCustomTarget = async () => {
    const label = customLabel.trim();
    const cmdLine = customCmd.trim();
    if (!label || !cmdLine) return;
    const parts = cmdLine.split(/\s+/);
    const command = parts[0]!;
    const args = parts.slice(1);
    const res = await window.desktopAPI.forkWorkbench.addTerminalTarget({
      label,
      kind: "custom",
      detail: cmdLine,
      command,
      args,
    });
    if (res.ok) {
      setCustomLabel("");
      setCustomCmd("");
      setShowAddForm(false);
      const list = await window.desktopAPI.forkWorkbench.listTerminalTargets();
      setTermTargets(list);
    }
  };

  const projectSuffix = activeProjectTitle ? ` · ${activeProjectTitle}` : "";

  return (
    <div
      data-slot="fork-workbench-controls"
      className="relative z-20 ml-auto flex shrink-0 items-center gap-0.5 pr-2.5"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
    >
      {/* Dynamic Terminal target picker (right-aligned popover) */}
      <div ref={menuRef} className="relative">
        <TooltipHint label={`Open Terminal (Mac / K8s / SSH)${projectSuffix}`} side="bottom">
          <button
            type="button"
            onClick={() => void handleToggleTermMenu()}
            aria-label="Open Terminal menu"
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
              termMenuOpen
                ? "bg-muted text-foreground"
                : "text-faint-foreground hover:bg-muted/50 hover:text-foreground",
            )}
          >
            <Terminal className="size-3.5" />
          </button>
        </TooltipHint>

        {termMenuOpen && (
          <div className="absolute right-0 top-full z-50 mt-1.5 w-80 rounded-lg border border-border bg-popover p-1.5 text-xs shadow-xl">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-muted-foreground">
              <span className="truncate">
                Open Terminal{projectSuffix}
              </span>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="shrink-0 pl-2 text-primary hover:underline"
              >
                {showAddForm ? "Cancel" : "+ Custom"}
              </button>
            </div>

            {showAddForm && (
              <div className="mb-1.5 space-y-1.5 rounded-md border border-border bg-background p-2">
                <input
                  type="text"
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="Label (e.g. Staging Pod)"
                  className="h-7 w-full rounded border border-border bg-card px-2 text-xs outline-none"
                />
                <input
                  type="text"
                  value={customCmd}
                  onChange={(e) => setCustomCmd(e.target.value)}
                  placeholder="Command (e.g. ssh my-host)"
                  className="h-7 w-full rounded border border-border bg-card px-2 font-mono text-[11px] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAddCustomTarget()}
                  className="h-7 w-full rounded bg-primary text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  Save target
                </button>
              </div>
            )}

            <div className="max-h-72 overflow-y-auto">
              {loadingTargets ? (
                <p className="px-2 py-2 text-muted-foreground">Discovering Mac / K8s / SSH…</p>
              ) : termTargets.length === 0 ? (
                <p className="px-2 py-2 text-muted-foreground">No targets discovered.</p>
              ) : (
                termTargets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => openTerminalForTarget(t)}
                    className="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-muted"
                  >
                    <span className="truncate font-medium text-foreground">{t.label}</span>
                    <span className="truncate font-mono text-[10px] text-muted-foreground">
                      {t.kind === "local" && localCwd ? `${t.detail} · ${localCwd}` : t.detail}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <TooltipHint label="Browser (agent + annotate)" side="bottom">
        <button
          type="button"
          onClick={openBrowser}
          aria-label="Open Browser tab"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-faint-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <Globe className="size-3.5" />
        </button>
      </TooltipHint>

      <TooltipHint label={`Git Diffs${projectSuffix}`} side="bottom">
        <button
          type="button"
          onClick={() => openPath(`/${activeWorkspaceSlug}/diffs`)}
          aria-label="Open Git Diffs tab"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-faint-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <GitBranch className="size-3.5" />
        </button>
      </TooltipHint>

      <TooltipHint
        label={`${filesPanelOpen ? "Hide" : "Show"} Project Files${projectSuffix}`}
        side="bottom"
      >
        <button
          type="button"
          onClick={toggleFilesPanel}
          aria-label="Toggle Project Files panel"
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
            filesPanelOpen
              ? "bg-muted text-foreground"
              : "text-faint-foreground hover:bg-muted/50 hover:text-foreground",
          )}
        >
          <PanelRight className="size-3.5" />
        </button>
      </TooltipHint>
    </div>
  );
}
