// Terminals outlive the tab that shows them. Only one tab is mounted at a
// time, so the screen, its scrollback and its cursor are kept here and the
// page only borrows them. A process ends when no tab can lead back to it.

import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import type { ForkTerminalData } from "@shared/fork-workbench";
import { useTabStore } from "@/stores/tab-store";
import { openBrowser, reachableIds } from "../shared/open-tab";
import { terminalFont, terminalTheme } from "./terminal-theme";

export interface TerminalStatus {
  phase: "opening" | "running" | "exited" | "failed";
  label: string;
  cwd: string;
  exitCode: number | null;
  error: string;
}

export interface TerminalRequest {
  targetId: string;
  label: string;
  cwd: string;
}

const api = () => window.desktopAPI.forkWorkbench;
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/;

export class LiveTerminal {
  readonly element = document.createElement("div");
  readonly term: Terminal;
  readonly search = new SearchAddon();
  private readonly fit = new FitAddon();
  private readonly listeners = new Set<() => void>();
  private status: TerminalStatus;
  /** Null until the buffer kept by the main process has been drawn. */
  private drawn: number | null = null;
  private early: ForkTerminalData[] = [];

  constructor(
    readonly id: string,
    private readonly request: TerminalRequest,
  ) {
    this.status = { phase: "opening", label: request.label, cwd: request.cwd, exitCode: null, error: "" };
    this.element.className = "h-full w-full";
    this.term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: terminalFont(),
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 10_000,
      theme: terminalTheme(),
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = "11";
    this.term.loadAddon(
      new WebLinksAddon((_event, url) => {
        if (LOCAL_URL.test(url)) openBrowser(url.replace("0.0.0.0", "localhost"));
        else void window.desktopAPI.openExternal(url);
      }),
    );
    this.term.onData((data) => api().writeTerminal(id, data));
    this.term.onResize(({ cols, rows }) => api().resizeTerminal(id, cols, rows));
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

  detach(): void {
    this.element.remove();
  }

  resize(): void {
    if (this.element.clientWidth > 0 && this.element.clientHeight > 0) this.fit.fit();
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
    this.update({ phase: "exited", exitCode });
  }

  async restart(): Promise<void> {
    await api().killTerminal(this.id);
    this.term.reset();
    await this.spawn();
    this.term.focus();
  }

  async stop(): Promise<void> {
    await api().killTerminal(this.id);
    this.update({ phase: "exited", exitCode: null });
  }

  dispose(): void {
    this.detach();
    this.term.dispose();
    this.listeners.clear();
  }

  private async start(): Promise<void> {
    const snapshot = await api().getTerminalSnapshot(this.id);
    if (!snapshot.exists) return this.spawn();
    this.term.write(snapshot.buffer);
    this.catchUp(snapshot.seq);
    this.update({
      phase: snapshot.running ? "running" : "exited",
      exitCode: snapshot.exitCode,
      label: this.request.label || snapshot.targetLabel,
      cwd: snapshot.cwd,
    });
    api().resizeTerminal(this.id, this.term.cols, this.term.rows);
  }

  private async spawn(): Promise<void> {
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
    if (!result.ok) return this.update({ phase: "failed", error: result.error ?? "The terminal did not start" });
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
  }
}

const live = new Map<string, LiveTerminal>();
let known = new Set<string>();
let started = false;

function closeUnreachable(): void {
  const reachable = reachableIds("terminal");
  for (const id of known) {
    if (reachable.has(id)) continue;
    void api().killTerminal(id);
    live.get(id)?.dispose();
    live.delete(id);
  }
  known = reachable;
}

/** Follow the app's tabs and theme. Safe to call again. */
export function startTerminals(): void {
  if (started) return;
  started = true;
  api().onTerminalData((chunk) => live.get(chunk.termId)?.receive(chunk));
  api().onTerminalExit(({ termId, exitCode }) => live.get(termId)?.exited(exitCode));
  known = reachableIds("terminal");
  useTabStore.subscribe((state, previous) => {
    if (state.byWorkspace !== previous.byWorkspace) closeUnreachable();
  });
  new MutationObserver(() => {
    const theme = terminalTheme();
    for (const terminal of live.values()) terminal.term.options.theme = theme;
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
}

export function liveTerminal(id: string, request: TerminalRequest): LiveTerminal {
  startTerminals();
  let terminal = live.get(id);
  if (!terminal) live.set(id, (terminal = new LiveTerminal(id, request)));
  return terminal;
}
