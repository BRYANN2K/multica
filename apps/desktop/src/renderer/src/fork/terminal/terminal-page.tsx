import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import "@xterm/xterm/css/xterm.css";
import { Copy, RotateCw, Search, Square } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import { FindBar } from "../shared/find-bar";
import { liveTerminal, type LiveTerminal, type TerminalStatus } from "./terminal-registry";

/** Drawing matches is also what makes the addon count them. */
const MATCH_COLORS = {
  matchBackground: "#b58900",
  matchOverviewRuler: "#b58900",
  activeMatchBackground: "#d9730d",
  activeMatchColorOverviewRuler: "#d9730d",
};

function describe({ phase, exitCode, error }: TerminalStatus): string {
  if (phase === "opening") return "Connecting";
  if (phase === "running") return "Running";
  if (phase === "failed") return error;
  return exitCode === null ? "Stopped" : `Ended with code ${exitCode}`;
}

export function TerminalPage() {
  const { termId = "default" } = useParams<{ termId: string }>();
  const [params] = useSearchParams();
  const targetId = params.get("target") || "local";
  const label = params.get("title") ?? "";
  const cwd = params.get("cwd") ?? "";
  const terminal = useMemo(() => liveTerminal(termId, { targetId, label, cwd }), [termId, targetId, label, cwd]);
  return <TerminalView key={termId} terminal={terminal} />;
}

function TerminalView({ terminal }: { terminal: LiveTerminal }) {
  const status = useSyncExternalStore(terminal.subscribe, terminal.getStatus);
  const container = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const running = status.phase === "running";

  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    terminal.attach(element);
    const observer = new ResizeObserver(() => terminal.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      terminal.detach();
    };
  }, [terminal]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || !event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      setSearching(true);
    };
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const folder = status.cwd.replace(/^\/Users\/[^/]+/, "~");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            running ? "bg-success" : status.phase === "opening" ? "bg-warning" : "bg-muted-foreground/40",
          )}
        />
        <span className="shrink-0 text-label font-medium">{status.label || "Terminal"}</span>
        <span className="min-w-0 truncate text-caption text-muted-foreground">
          {running ? <span className="font-mono">{folder}</span> : describe(status)}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton size="icon-xs" label="Find (⌘F)" aria-pressed={searching} onClick={() => setSearching(true)}>
            <Search />
          </IconButton>
          <IconButton
            size="icon-xs"
            label="Copy ID for multica-terminal"
            onClick={() =>
              void copyText(terminal.id).then((ok) =>
                ok ? toast.success("Terminal ID copied") : toast.error("Copy failed"),
              )
            }
          >
            <Copy />
          </IconButton>
          <IconButton size="icon-xs" label="Restart" onClick={() => void terminal.restart()}>
            <RotateCw />
          </IconButton>
          <IconButton size="icon-xs" label="Stop" disabled={!running} onClick={() => void terminal.stop()}>
            <Square />
          </IconButton>
        </div>
      </header>
      {searching ? (
        <TerminalFind
          terminal={terminal}
          onClose={() => {
            setSearching(false);
            terminal.search.clearDecorations();
            terminal.term.focus();
          }}
        />
      ) : null}
      <div className="relative min-h-0 flex-1">
        <div ref={container} className="absolute inset-0 pt-2 pl-3" onClick={() => terminal.term.focus()} />
        {status.phase === "exited" || status.phase === "failed" ? (
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 border-t bg-surface-raised px-3 py-2">
            <span className="mr-auto min-w-0 truncate text-caption">{describe(status)}</span>
            <Button size="xs" onClick={() => void terminal.restart()}>
              <RotateCw />
              Restart
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TerminalFind({ terminal, onClose }: { terminal: LiveTerminal; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ at: number; count: number } | null>(null);

  useEffect(() => {
    const results = terminal.search.onDidChangeResults(({ resultIndex, resultCount }) =>
      setFound({ at: resultIndex + 1, count: resultCount }),
    );
    return () => results.dispose();
  }, [terminal]);

  const find = (text: string, direction: 1 | -1, incremental = false) => {
    if (!text) return terminal.search.clearDecorations();
    const options = { incremental, decorations: MATCH_COLORS };
    if (direction === 1) terminal.search.findNext(text, options);
    else terminal.search.findPrevious(text, options);
  };

  return (
    <FindBar
      label="Find in terminal"
      query={query}
      found={found}
      onQuery={(next) => {
        setQuery(next);
        find(next, -1, true);
      }}
      // The newest output is at the bottom, so Enter goes up.
      onStep={(direction) => find(query, direction === 1 ? -1 : 1)}
      onClose={onClose}
    />
  );
}
