// Terminals outlive the tab that shows them. Only one tab is mounted at a
// time, so the screen, its scrollback and its cursor are kept here and the
// page only borrows them. A process ends when no tab can lead back to it.

import type { FitAddon, SearchAddon, Terminal } from "ghostty-web";
import type { ForkTerminalData, ForkTerminalState } from "@shared/fork-workbench";
import { useTabStore } from "@/stores/tab-store";
import type { AgentConversation } from "../shared/agent-control";
import { followLink, reachableTabs } from "../shared/open-tab";
import { useForkSettings } from "../shared/settings-store";
import type { TerminalEngine } from "./terminal-engine";

export interface TerminalStatus extends ForkTerminalState {
  phase: "opening" | "running" | "exited" | "failed";
  label: string;
  cwd: string;
  exitCode: number | null;
  error: string;
  /** The conversation with the agent it was handed to. */
  chat: AgentConversation | null;
}

export interface TerminalRequest {
  targetId: string;
  label: string;
  cwd: string;
}

const api = () => window.desktopAPI.forkWorkbench;
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

const fontSizeOf = ({ options }: TerminalEngine) => useForkSettings.getState().terminalFontSize || (options.fontSize ?? 13);

export class LiveTerminal {
  readonly element = document.createElement("div");
  readonly term: Terminal;
  readonly search: SearchAddon;
  private readonly fit: FitAddon;
  private readonly listeners = new Set<() => void>();
  private status: TerminalStatus;
  /** Null for a process started before this window was loaded. */
  startedAt: number | null = null;
  /** Null until the buffer kept by the main process has been drawn. */
  private drawn: number | null = null;
  private early: ForkTerminalData[] = [];
  /** Old output still contains the questions programs asked; they were answered then. */
  private replaying = false;

  constructor(
    readonly id: string,
    private readonly request: TerminalRequest,
    private readonly engine: TerminalEngine,
  ) {
    this.status = {
      phase: "opening",
      label: request.label,
      cwd: request.cwd,
      exitCode: null,
      error: "",
      program: "",
      busy: false,
      driver: null,
      chat: null,
    };
    this.element.className = "h-full w-full";
    const { ghostty, options } = engine;
    this.term = new ghostty.Terminal({
      ...options,
      fontSize: fontSizeOf(engine),
      theme: engine.theme(),
      onLinkActivate: followLink,
    });
    this.fit = new ghostty.FitAddon();
    this.search = new ghostty.SearchAddon();
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.attachCustomKeyEventHandler((event) => this.onShortcut(event));
    this.term.onKey(({ domEvent }) => {
      // Typing takes the wheel, as it would from any autopilot.
      if (!domEvent.metaKey && !MODIFIERS.has(domEvent.key) && this.status.driver && !this.status.driver.held) this.hold(true);
    });
    this.term.onData((data) => {
      if (!this.replaying) api().writeTerminal(id, data);
    });
    this.term.onResize(({ cols, rows }) => {
      if (!this.replaying) api().resizeTerminal(id, cols, rows);
    });
  }

  /** Put the screen in a page, and start the process the first time. */
  attach(container: HTMLElement): void {
    container.append(this.element);
    const first = !this.term.element;
    if (first) this.term.open(this.element);
    this.resize();
    this.term.focus();
    if (first) void this.start();
  }

  /** `from` lets go only of a screen it still holds: another place may have taken it. */
  detach(from?: HTMLElement): void {
    if (!from || this.element.parentElement === from) this.element.remove();
  }

  resize(): void {
    if (!this.replaying && this.element.clientWidth > 0 && this.element.clientHeight > 0) this.fit.fit();
  }

  getStatus = (): TerminalStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  receive(chunk: ForkTerminalData): void {
    if (this.drawn === null) this.early.push(chunk);
    else if (chunk.seq > this.drawn) {
      this.drawn = chunk.seq;
      this.term.write(chunk.data);
    }
  }

  exited(exitCode: number): void {
    this.update({ phase: "exited", exitCode, program: "", busy: false, driver: null });
  }

  changed({ program, busy, driver }: ForkTerminalState): void {
    this.update({ program, busy, driver });
  }

  hold(held: boolean): void {
    api().holdTerminal(this.id, held);
    if (held) this.term.focus();
  }

  setChat(chat: AgentConversation | null): void {
    this.update({ chat });
  }

  applyTheme(): void {
    this.term.options = { theme: this.engine.theme() };
  }

  applyFontSize(): void {
    this.term.options.fontSize = fontSizeOf(this.engine);
    this.resize();
  }

  private onShortcut(event: KeyboardEvent): boolean {
    if (event.type !== "keydown" || !event.metaKey || event.ctrlKey || event.altKey) return true;
    const key = event.key.toLowerCase();
    if (key === "c" && this.term.hasSelection()) this.term.copySelection();
    else if (key === "k") this.term.clear();
    else return true;
    event.preventDefault();
    return false;
  }

  async restart(): Promise<void> {
    await api().killTerminal(this.id);
    this.term.reset();
    await this.spawn();
    this.term.focus();
  }

  async stop(): Promise<void> {
    await api().killTerminal(this.id);
    this.update({ phase: "exited", exitCode: null, program: "", busy: false, driver: null });
  }

  dispose(): void {
    this.detach();
    this.term.dispose();
    this.listeners.clear();
  }

  private async start(): Promise<void> {
    const snapshot = await api().getTerminalSnapshot(this.id);
    if (!snapshot.exists) return this.spawn();
    // Drawn at the size it was written for, then fitted to this tab.
    this.replaying = true;
    this.term.resize(snapshot.cols, snapshot.rows);
    this.term.write(snapshot.buffer, () => {
      this.replaying = false;
      this.resize();
      api().resizeTerminal(this.id, this.term.cols, this.term.rows);
    });
    this.catchUp(snapshot.seq);
    this.update({
      phase: snapshot.running ? "running" : "exited",
      exitCode: snapshot.exitCode,
      label: this.request.label || snapshot.targetLabel,
      cwd: snapshot.cwd,
      program: snapshot.program,
      busy: snapshot.busy,
      driver: snapshot.driver,
    });
  }

  private async spawn(): Promise<void> {
    this.startedAt = Date.now();
    this.drawn = null;
    this.early = [];
    this.update({ phase: "opening", exitCode: null, error: "" });
    const result = await api().spawnTerminal({
      termId: this.id,
      targetId: this.request.targetId,
      cwd: this.request.cwd || undefined,
      cols: this.term.cols,
      rows: this.term.rows,
    });
    this.catchUp(0);
    if (!result.ok) return this.update({ phase: "failed", error: result.error ?? "" });
    // It can already be over, e.g. a host that refuses the connection.
    const phase = this.status.phase === "exited" ? "exited" : "running";
    this.update({ phase, label: this.request.label || result.targetLabel || this.status.label, cwd: result.cwd ?? "" });
  }

  private catchUp(seq: number): void {
    this.drawn = seq;
    const early = this.early;
    this.early = [];
    for (const chunk of early) this.receive(chunk);
  }

  private update(patch: Partial<TerminalStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) listener();
    announce();
  }
}

const live = new Map<string, LiveTerminal>();
/** Terminals a tab leads to, with the address of that tab. */
let known = new Map<string, string>();
let started = false;

/** A command whose tab was closed, before it is stopped. */
export interface LeftTerminal {
  id: string;
  program: string;
  /** Address of the tab that showed it. */
  url: string;
  seconds: number;
}

const leaving = new Map<string, ReturnType<typeof setTimeout>>();
let farewell: { left: (terminal: LeftTerminal) => void; settled: (id: string) => void } | null = null;

/** Hear about commands that outlive their tab, and when that is over. */
export function onTerminalLeft(listener: NonNullable<typeof farewell>): () => void {
  farewell = listener;
  return () => {
    if (farewell === listener) farewell = null;
  };
}

let listed: readonly LiveTerminal[] = [];
const watchers = new Set<() => void>();

/** Told after the render: a terminal is made while one is drawn. */
function announce(): void {
  queueMicrotask(() => {
    listed = [...live.values()];
    for (const watcher of watchers) watcher();
  });
}

/** Every terminal of this window. A new list at each change of any of them. */
export const openTerminals = () => listed;

export function watchTerminals(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

export const stopTerminal = (id: string): void => void live.get(id)?.stop();

function settle(id: string): void {
  clearTimeout(leaving.get(id));
  if (leaving.delete(id)) farewell?.settled(id);
}

function end(id: string): void {
  settle(id);
  void api().killTerminal(id);
  live.get(id)?.dispose();
  live.delete(id);
  announce();
}

/** Its tab is gone. A running command gets a delay, so that closing can be undone. */
function leave(id: string, url: string): void {
  const status = live.get(id)?.getStatus();
  const seconds = useForkSettings.getState().terminalGraceSeconds;
  if (!status?.busy || !seconds) return end(id);
  leaving.set(id, setTimeout(end, seconds * 1000, id));
  farewell?.left({ id, program: status.program, url, seconds });
}

function closeUnreachable(): void {
  const reachable = reachableTabs("terminal");
  for (const id of leaving.keys()) if (reachable.has(id)) settle(id);
  for (const [id, url] of known) if (!reachable.has(id)) leave(id, url);
  known = reachable;
}

/** Follow the app's tabs and theme. Safe to call again. */
export function startTerminals(): void {
  if (started) return;
  started = true;
  api().onTerminalData((chunk) => live.get(chunk.termId)?.receive(chunk));
  api().onTerminalState(({ termId, ...state }) => live.get(termId)?.changed(state));
  api().onTerminalExit(({ termId, exitCode }) => live.get(termId)?.exited(exitCode));
  useForkSettings.subscribe(({ terminalFontSize }, before) => {
    if (terminalFontSize !== before.terminalFontSize) for (const terminal of live.values()) terminal.applyFontSize();
  });
  known = reachableTabs("terminal");
  // A reload forgets the delays, and with them who has to stop what.
  window.addEventListener("pagehide", () => [...leaving.keys()].forEach(end));
  useTabStore.subscribe((state, previous) => {
    if (state.byWorkspace !== previous.byWorkspace) closeUnreachable();
  });
  new MutationObserver(() => {
    for (const terminal of live.values()) terminal.applyTheme();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
}

export function liveTerminal(id: string, request: TerminalRequest, engine: TerminalEngine): LiveTerminal {
  startTerminals();
  let terminal = live.get(id);
  if (!terminal) {
    live.set(id, (terminal = new LiveTerminal(id, request, engine)));
    announce();
  }
  return terminal;
}
