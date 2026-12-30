import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, MessageSquare, RotateCw, Search, Square } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import { AgentChat } from "@multica/views/chat/agent-chat";
import { useT } from "@multica/views/i18n";
import { SidePane } from "../browser/side-pane";
import { AgentPicker, DriverControls, HandOver, useAgents } from "../shared/agent-control";
import { FindBar } from "../shared/find-bar";
import { BesideButton, InBeside, ownsKeys } from "../window/beside-button";
import { explain } from "../shared/known-errors";
import { Message } from "../shared/message";
import type { WorkbenchT } from "../shared/workbench-t";
import { agentForProgram, handOverMessage } from "./terminal-agent";
import { loadTerminalEngine, type TerminalEngine } from "./terminal-engine";
import { liveTerminal, type LiveTerminal, type TerminalStatus } from "./terminal-registry";

const BAR = "absolute inset-x-0 bottom-0 flex items-center gap-3 border-t bg-surface-raised px-3 py-2";

function describe(t: WorkbenchT, { phase, exitCode, error }: TerminalStatus): string {
  if (phase === "opening") return t(($) => $.terminal.connecting);
  if (phase === "running") return t(($) => $.terminal.running);
  if (phase === "failed") return error ? explain(t, error) : t(($) => $.known.not_started);
  return exitCode === null ? t(($) => $.terminal.stopped) : t(($) => $.terminal.ended, { code: exitCode });
}

export function TerminalPage() {
  const { termId = "default" } = useParams<{ termId: string }>();
  const [params] = useSearchParams();
  return <TerminalScreen termId={termId} params={params} />;
}

export function TerminalScreen({ termId, params }: { termId: string; params: URLSearchParams }) {
  const { t } = useT("workbench");
  const targetId = params.get("target") || "local";
  const label = params.get("title") ?? "";
  const cwd = params.get("cwd") ?? "";
  const { data: engine, error } = useQuery({
    queryKey: ["fork", "terminal", "engine"],
    queryFn: loadTerminalEngine,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const terminal = useMemo(
    () => (engine ? liveTerminal(termId, { targetId, label, cwd }, engine) : null),
    [engine, termId, targetId, label, cwd],
  );
  if (error) return <Message title={t(($) => $.terminal.not_loaded)}>{error.message}</Message>;
  if (!engine || !terminal) return null;
  return <TerminalView key={termId} terminal={terminal} engine={engine} />;
}

function TerminalView({ terminal, engine }: { terminal: LiveTerminal; engine: TerminalEngine }) {
  const { t } = useT("workbench");
  const status = useSyncExternalStore(terminal.subscribe, terminal.getStatus);
  const container = useRef<HTMLDivElement>(null);
  const beside = useContext(InBeside);
  const [searching, setSearching] = useState(false);
  const agents = useAgents();
  const [picked, setPicked] = useState<string | null>(null);
  const [declined, setDeclined] = useState("");
  const [chatOpen, setChatOpen] = useState(true);
  const running = status.phase === "running";
  const [asked, setAsked] = useState<"restart" | "stop" | null>(null);
  // The command can end by itself while the question is on screen.
  const asking = status.busy ? asked : null;
  const act = (action: "restart" | "stop") => {
    setAsked(null);
    void terminal[action]();
  };
  const keep = () => {
    setAsked(null);
    terminal.term.focus();
  };
  /** A shell with nothing running has nothing to lose. */
  const ask = (action: "restart" | "stop") => (status.busy ? setAsked(action) : act(action));

  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    terminal.attach(element);
    const observer = new ResizeObserver(() => terminal.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      terminal.detach(element);
    };
  }, [terminal]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || !event.metaKey || event.shiftKey || event.altKey) return;
      if (!ownsKeys(event, beside)) return;
      event.preventDefault();
      event.stopPropagation();
      setSearching(true);
    };
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [beside]);

  const { chat, driver, program } = status;
  const suggested = chat || driver || declined === program ? null : agentForProgram(agents, program);
  const candidate = agents.find((agent) => agent.id === picked) ?? suggested;
  const chatAgent = agents.find((agent) => agent.id === chat?.agentId) ?? null;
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
        <span className="shrink-0 text-label font-medium">{status.label || t(($) => $.tab.terminal)}</span>
        <span className="min-w-0 truncate text-caption text-muted-foreground">
          {running ? <span className="font-mono">{folder}</span> : describe(t, status)}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <DriverControls driver={driver} onHold={(held) => terminal.hold(held)} />
          {chat ? (
            <IconButton
              size="icon-xs"
              label={chatAgent ? t(($) => $.agent.chat_with, { agent: chatAgent.name }) : t(($) => $.agent.chat)}
              aria-pressed={chatOpen}
              onClick={() => setChatOpen(!chatOpen)}
            >
              <MessageSquare />
            </IconButton>
          ) : null}
          {running ? (
            <AgentPicker agents={agents} onPick={setPicked} />
          ) : null}
          <IconButton size="icon-xs" label={t(($) => $.terminal.find_key)} aria-pressed={searching} onClick={() => setSearching(true)}>
            <Search />
          </IconButton>
          <IconButton
            size="icon-xs"
            label={t(($) => $.terminal.copy_id)}
            onClick={() =>
              void copyText(terminal.id).then((ok) =>
                ok ? toast.success(t(($) => $.terminal.id_copied)) : toast.error(t(($) => $.common.copy_failed)),
              )
            }
          >
            <Copy />
          </IconButton>
          <IconButton size="icon-xs" label={t(($) => $.terminal.restart)} onClick={() => ask("restart")}>
            <RotateCw />
          </IconButton>
          <IconButton size="icon-xs" label={t(($) => $.terminal.stop)} disabled={!running} onClick={() => ask("stop")}>
            <Square />
          </IconButton>
          <BesideButton />
        </div>
      </header>
      {searching ? (
        <TerminalFind
          terminal={terminal}
          onClose={() => {
            setSearching(false);
            terminal.search.clear();
            terminal.term.focus();
          }}
        />
      ) : null}
      {running && candidate ? (
        <HandOver
          key={candidate.id}
          agent={candidate}
          message={(task) => handOverMessage(task, terminal.id, program)}
          onStarted={(started) => terminal.setChat(started)}
          onClose={() => {
            setPicked(null);
            setDeclined(program);
            setChatOpen(true);
            terminal.term.focus();
          }}
        />
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1" style={{ background: engine.theme().background }}>
          <div ref={container} className="absolute inset-0 pt-2 pl-3" onClick={() => terminal.term.focus()} />
          {asking ? (
            <div
              role="alertdialog"
              aria-labelledby="terminal-still-running"
              className={BAR}
              onKeyDown={(event) => {
                if (event.key === "Escape") keep();
              }}
            >
              <span id="terminal-still-running" className="mr-auto min-w-0 truncate text-caption">
                {t(($) => $.terminal.still_running, { program })}
              </span>
              <Button size="xs" variant="ghost" onClick={keep}>
                {t(($) => $.terminal.cancel)}
              </Button>
              <Button size="xs" variant="destructive" autoFocus onClick={() => act(asking)}>
                {t(($) => $.terminal[asking])}
              </Button>
            </div>
          ) : null}
          {status.phase === "exited" || status.phase === "failed" ? (
            <div className={BAR}>
              <span className="mr-auto min-w-0 truncate text-caption">{describe(t, status)}</span>
              <Button size="xs" onClick={() => void terminal.restart()}>
                <RotateCw />
                {t(($) => $.terminal.restart)}
              </Button>
            </div>
          ) : null}
        </div>
        {chat && chatOpen ? (
          <SidePane title={chatAgent?.name ?? t(($) => $.agent.name)} onClose={() => setChatOpen(false)}>
            <AgentChat key={chat.sessionId} agent={chatAgent} sessionId={chat.sessionId} />
          </SidePane>
        ) : null}
      </div>
    </div>
  );
}

function TerminalFind({ terminal, onClose }: { terminal: LiveTerminal; onClose: () => void }) {
  const { t } = useT("workbench");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ at: number; count: number } | null>(null);

  useEffect(() => {
    const results = terminal.search.onDidChangeResults(({ resultIndex, resultCount }) =>
      setFound({ at: resultIndex + 1, count: resultCount }),
    );
    return () => results.dispose();
  }, [terminal]);

  return (
    <FindBar
      label={t(($) => $.terminal.find_in)}
      query={query}
      found={found}
      onQuery={(next) => {
        setQuery(next);
        // A new search starts at the newest match, where the eye already is.
        if (next) terminal.search.findNext(next);
        else terminal.search.clear();
      }}
      // The newest output is at the bottom, so Enter goes up.
      onStep={(direction) => {
        if (!query) return;
        if (direction === 1) terminal.search.findNext(query);
        else terminal.search.findPrevious(query);
      }}
      onClose={onClose}
    />
  );
}
