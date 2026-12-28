// Fork-only Dynamic Interactive Terminal tab (`/:workspaceSlug/terminal/:termId`).
// Powered by @xterm/xterm + Electron POSIX PTY bridge; supports Local Mac,
// dynamically discovered K8s pods, SSH hosts, and custom targets — and stays
// live-shared with agents via `multica-terminal`.

import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { toast } from "sonner";
import { Copy, RefreshCw, Terminal as TerminalIcon, Trash2 } from "@multica/ui/icons";
import { copyText } from "@multica/ui/lib/clipboard";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";

export function ForkTerminalPage() {
  const { termId } = useParams<{ termId: string }>();
  const [searchParams] = useSearchParams();
  const id = termId || "default";
  const targetId = searchParams.get("target") || "local";
  const cwdParam = searchParams.get("cwd") || "";
  const selectedProject = useForkWorkbenchStore((s) => s.selectedProjectPath);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  const [targetLabel, setTargetLabel] = useState(searchParams.get("title") || targetId);
  const [cwd, setCwd] = useState(cwdParam || selectedProject || "");
  const [running, setRunning] = useState(true);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [restartSeq, setRestartSeq] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "Geist Mono, JetBrains Mono, Menlo, Monaco, monospace",
      fontSize: 12.5,
      lineHeight: 1.3,
      theme: {
        background: "#121214",
        foreground: "#e4e4e7",
        cursor: "#e4e4e7",
        selectionBackground: "rgba(255,255,255,0.18)",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();
    xtermRef.current = term;
    fitRef.current = fit;

    const api = window.desktopAPI.forkWorkbench;
    const unsubData = api.onTerminalData((payload) => {
      if (payload.termId === id) {
        term.write(payload.data);
      }
    });
    const unsubExit = api.onTerminalExit((payload) => {
      if (payload.termId === id) {
        setRunning(false);
        setExitCode(payload.exitCode);
        term.writeln(`\r\n\x1b[90m[process exited with code ${payload.exitCode}]\x1b[0m`);
      }
    });

    const inputDisposable = term.onData((data) => {
      void api.writeTerminal(id, data);
    });

    const resizeObs = new ResizeObserver(() => {
      try {
        fit.fit();
        void api.resizeTerminal(id, term.cols, term.rows);
      } catch {
        // ignore resize race
      }
    });
    resizeObs.observe(el);

    // Attach to existing running session buffer or spawn fresh PTY
    void (async () => {
      const buf = await api.getTerminalBuffer(id);
      if (buf.rawBuffer) {
        term.write(buf.rawBuffer);
        setTargetLabel(buf.targetLabel || targetId);
        setCwd(buf.cwd || cwdParam);
        setRunning(buf.running);
        if (buf.running) {
          void api.resizeTerminal(id, term.cols, term.rows);
          return;
        }
      }
      const res = await api.spawnTerminal({
        termId: id,
        targetId,
        cwd: cwdParam || (targetId === "local" ? selectedProject || undefined : undefined),
        cols: term.cols,
        rows: term.rows,
      });
      if (res.ok) {
        setRunning(true);
        setExitCode(null);
        if (res.targetLabel) setTargetLabel(res.targetLabel);
        if (res.cwd) setCwd(res.cwd);
      } else {
        setRunning(false);
        term.writeln(`\x1b[31mFailed to start terminal: ${res.error || "unknown error"}\x1b[0m`);
      }
    })();

    return () => {
      resizeObs.disconnect();
      inputDisposable.dispose();
      unsubData();
      unsubExit();
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, targetId, restartSeq]);

  const handleRestart = async () => {
    await window.desktopAPI.forkWorkbench.killTerminal(id);
    setRestartSeq((s) => s + 1);
  };

  const handleKill = async () => {
    await window.desktopAPI.forkWorkbench.killTerminal(id);
    setRunning(false);
    toast.success("Terminal process stopped");
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#121214]">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium text-foreground">{targetLabel}</span>
          <span
            className={`size-2 shrink-0 rounded-full ${running ? "bg-success" : "bg-muted-foreground/50"}`}
            title={running ? "Running" : `Exited (${exitCode ?? 0})`}
          />
          {cwd && targetId === "local" && (
            <span className="hidden truncate font-mono text-[11px] text-muted-foreground md:inline">
              {cwd}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              void copyText(id).then((ok) => {
                if (ok) toast.success(`Copied terminal ID: ${id}`);
              })
            }
            className="flex h-6 items-center gap-1 rounded border border-border px-1.5 font-mono text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Copy terminal ID for multica-terminal CLI"
          >
            <Copy className="size-3" />
            {id}
          </button>
          <button
            type="button"
            onClick={() => void handleRestart()}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Restart terminal"
          >
            <RefreshCw className="size-3" />
          </button>
          <button
            type="button"
            disabled={!running}
            onClick={() => void handleKill()}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-40"
            title="Stop terminal"
          >
            <Trash2 className="size-3" />
          </button>
        </div>
      </div>

      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden p-1.5" />
    </div>
  );
}
