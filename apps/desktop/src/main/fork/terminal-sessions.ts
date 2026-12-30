// Terminal processes and their recent output. Views come and go; a session
// lives until its process exits and its tab closes.

import { stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import type {
  ForkTerminalData,
  ForkDriver,
  ForkTerminalSnapshot,
  ForkTerminalSpawnRequest,
  ForkTerminalSpawnResult,
  ForkTerminalState,
} from "../../shared/fork-workbench";
import type { TerminalScreen } from "./terminal-screen";
import { TERMINAL_PATH, loginShell, type TerminalCommand } from "./terminal-targets";

/** The part of node-pty this uses. */
export interface PtyProcess {
  onData: (listener: (data: string) => void) => void;
  onExit: (listener: (event: { exitCode: number }) => void) => void;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: (signal?: string) => void;
  /** Name of the program in front. */
  readonly process?: string;
}

export type SpawnPty = (
  file: string,
  args: string[],
  options: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> },
) => PtyProcess;

export interface TerminalSessionsOptions {
  spawn: SpawnPty;
  resolveTarget: (id: string) => Promise<TerminalCommand | null>;
  onData: (event: ForkTerminalData) => void;
  onExit: (event: { termId: string; exitCode: number }) => void;
  onState: (event: ForkTerminalState & { termId: string }) => void;
  /** A terminal still works without one; only agents read it. */
  openScreen: (cols: number, rows: number) => Promise<TerminalScreen | null>;
}

export type AgentWrite = "sent" | "held" | "gone";

interface Session {
  termId: string;
  targetId: string;
  targetLabel: string;
  cwd: string;
  pty: PtyProcess;
  buffer: string;
  seq: number;
  pending: string;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  exitCode: number | null;
  startedAt: number;
  cols: number;
  rows: number;
  screen: TerminalScreen | null;
  /** Whether a tab answers the program's questions about its terminal. */
  attached: boolean;
  program: string;
  /** The program the terminal was opened on: alone in front, nothing is running. */
  shell: string;
  programTimer: ReturnType<typeof setTimeout> | null;
  driver: ForkDriver | null;
  driverTimer: ReturnType<typeof setTimeout> | null;
}

/** A login shell calls itself `-zsh`. */
const programName = (path: string) => path.split("/").at(-1)!.replace(/^-/, "");
const isBusy = ({ program, shell }: Session) => program !== "" && program !== shell;

const MAX_BUFFER = 400_000;
/** Group output for a frame or so: a build log arrives in thousands of chunks. */
const FLUSH_MS = 8;
/** Starting or leaving a program prints something, so output is when to look. */
const PROGRAM_MS = 400;
/** An agent this long without touching the terminal has moved on. */
const DRIVER_IDLE_MS = 10 * 60_000;
const KEY_GAP_MS = 40;

const clamp = (value: number | undefined, min: number, max: number, fallback: number) =>
  Math.max(min, Math.min(max, Math.floor(Number(value) || fallback)));

/** Drop the oldest output at a line break, so no escape sequence is cut in half. */
export function trimBuffer(buffer: string, max = MAX_BUFFER): string {
  if (buffer.length <= max) return buffer;
  const from = buffer.length - max;
  const lineEnd = buffer.indexOf("\n", from);
  return buffer.slice(lineEnd < 0 ? from : lineEnd + 1);
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B(?:\][^\x07\x1B]*(?:\x07|\x1B\\)|\[[0-?]*[ -/]*[@-~]|[PX^_][^\x1B]*\x1B\\|[ -/]*[0-~])/g;

/** Output as a person would read it: no escapes, and redrawn lines once. */
export function plainText(raw: string): string {
  return raw
    .replace(ANSI_RE, "")
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((line) => {
      // A carriage return rewrites the line, as progress bars do.
      const parts = line.split("\r").filter(Boolean);
      let text = parts.at(-1) ?? "";
      // eslint-disable-next-line no-control-regex
      while (/[^\x08]\x08/.test(text)) text = text.replace(/[^\x08]\x08/g, "");
      // eslint-disable-next-line no-control-regex
      return text.replace(/[\x00-\x08\x0B-\x1F\x7F]/g, "");
    })
    .join("\n");
}

/** A clean environment: nothing of the app that launched Multica leaks in. */
export function terminalEnv(): Record<string, string> {
  const user = process.env.USER || process.env.LOGNAME || "";
  return {
    HOME: homedir(),
    USER: user,
    LOGNAME: user,
    SHELL: loginShell(),
    TMPDIR: tmpdir(),
    LANG: process.env.LANG || "en_US.UTF-8",
    PATH: TERMINAL_PATH,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    TERM_PROGRAM: "Multica",
    ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}),
  };
}

async function usableCwd(cwd: string | undefined): Promise<string> {
  // An agent worktree can be gone by the time its tab is restored.
  if (cwd && (await stat(cwd).then((info) => info.isDirectory(), () => false))) return cwd;
  return homedir();
}

export class TerminalSessions {
  private readonly sessions = new Map<string, Session>();
  private readonly opening = new Map<string, Promise<ForkTerminalSpawnResult>>();

  constructor(private readonly options: TerminalSessionsOptions) {}

  /** Open a session, or join the one already running under this id. */
  spawn(request: ForkTerminalSpawnRequest, attached = false): Promise<ForkTerminalSpawnResult> {
    const { termId } = request;
    const current = this.sessions.get(termId);
    if (current?.running) {
      current.attached ||= attached;
      return Promise.resolve({ ok: true, termId, targetLabel: current.targetLabel, cwd: current.cwd });
    }
    const pending = this.opening.get(termId);
    if (pending) return pending;
    const opening = this.open(request, attached).finally(() => this.opening.delete(termId));
    this.opening.set(termId, opening);
    return opening;
  }

  private async open(request: ForkTerminalSpawnRequest, attached: boolean): Promise<ForkTerminalSpawnResult> {
    const { termId } = request;
    try {
      const command = await this.options.resolveTarget(request.targetId);
      if (!command) return { ok: false, termId, error: "This terminal target no longer exists" };
      const cwd = await usableCwd(request.cwd);
      const cols = clamp(request.cols, 20, 500, 120);
      const rows = clamp(request.rows, 5, 200, 35);
      const screen = await this.options.openScreen(cols, rows).catch(() => null);
      const pty = this.options.spawn(command.file, command.args, {
        name: "xterm-256color",
        cols,
        rows,
        cwd,
        env: terminalEnv(),
      });
      const session: Session = {
        termId,
        targetId: request.targetId,
        targetLabel: command.label,
        cwd,
        pty,
        buffer: "",
        seq: 0,
        pending: "",
        timer: null,
        running: true,
        exitCode: null,
        startedAt: Date.now(),
        cols,
        rows,
        screen,
        attached,
        program: "",
        shell: programName(command.file),
        programTimer: null,
        driver: null,
        driverTimer: null,
      };
      this.sessions.get(termId)?.screen?.free();
      this.sessions.set(termId, session);
      pty.onData((data) => {
        session.pending += data;
        session.timer ??= setTimeout(() => this.flush(session), FLUSH_MS);
      });
      pty.onExit(({ exitCode }) => {
        this.flush(session);
        session.running = false;
        session.exitCode = exitCode;
        if (session.programTimer) clearTimeout(session.programTimer);
        session.program = "";
        this.setDriver(session, null);
        if (this.owns(session)) this.options.onExit({ termId, exitCode });
      });
      if (request.initialCommand) pty.write(`${request.initialCommand}\r`);
      return { ok: true, termId, targetLabel: command.label, cwd };
    } catch (err) {
      return { ok: false, termId, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private flush(session: Session): void {
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    if (!session.pending) return;
    const data = session.pending;
    session.pending = "";
    session.seq += 1;
    session.buffer = trimBuffer(session.buffer + data);
    if (session.screen) {
      session.screen.write(data);
      const reply = session.screen.takeReply();
      if (reply && !session.attached && session.running) session.pty.write(reply);
    }
    session.programTimer ??= setTimeout(() => this.lookAtProgram(session), PROGRAM_MS);
    if (this.owns(session)) this.options.onData({ termId: session.termId, data, seq: session.seq });
  }

  private lookAtProgram(session: Session): void {
    session.programTimer = null;
    if (!session.running) return;
    const program = programName(session.pty.process ?? "");
    if (program === session.program) return;
    session.program = program;
    this.announce(session);
  }

  private announce(session: Session): void {
    const { termId, program, driver } = session;
    if (this.owns(session)) this.options.onState({ termId, program, busy: isBusy(session), driver });
  }

  private setDriver(session: Session, driver: ForkDriver | null): void {
    if (session.driverTimer) clearTimeout(session.driverTimer);
    session.driverTimer = driver ? setTimeout(() => this.setDriver(session, null), DRIVER_IDLE_MS) : null;
    const { driver: before } = session;
    session.driver = driver;
    if (before?.name !== driver?.name || before?.held !== driver?.held) this.announce(session);
  }

  /** False once closed: a restarted terminal reuses the id and must not hear its predecessor. */
  private owns(session: Session): boolean {
    return this.sessions.get(session.termId) === session;
  }

  write(termId: string, data: string): boolean {
    const session = this.sessions.get(termId);
    if (!session?.running) return false;
    session.pty.write(data);
    return true;
  }

  /** Type for an agent, unless a person has taken the terminal from it. */
  async agentWrite(termId: string, agent: string, parts: string[]): Promise<AgentWrite> {
    for (const [index, part] of parts.entries()) {
      // Sent together, an escape key and the next one read as a single sequence.
      if (index > 0) await new Promise((done) => setTimeout(done, KEY_GAP_MS));
      const session = this.sessions.get(termId);
      if (!session?.running) return "gone";
      if (agent && session.driver?.held) return "held";
      if (agent) this.touch(termId, agent);
      session.pty.write(part);
    }
    return "sent";
  }

  /** Any use by an agent keeps it at the keyboard; only typing puts it there. */
  touch(termId: string, agent: string): void {
    const session = this.sessions.get(termId);
    if (session?.running && agent) this.setDriver(session, { name: agent, held: session.driver?.held ?? false });
  }

  keepDriver(termId: string): void {
    const session = this.sessions.get(termId);
    if (session?.driver) this.setDriver(session, session.driver);
  }

  hold(termId: string, held: boolean): void {
    const session = this.sessions.get(termId);
    if (session?.driver) this.setDriver(session, { ...session.driver, held });
  }

  release(termId: string): boolean {
    const session = this.sessions.get(termId);
    if (session) this.setDriver(session, null);
    return Boolean(session);
  }

  isHeld(termId: string): boolean {
    return this.sessions.get(termId)?.driver?.held ?? false;
  }

  usesApplicationCursor(termId: string): boolean {
    return this.sessions.get(termId)?.screen?.usesApplicationCursor() ?? false;
  }

  /** What a person sees: the screen of a full-screen program, else the output so far. */
  readable(termId: string, wantScreen = false): { text: string; isScreen: boolean } | null {
    const session = this.sessions.get(termId);
    if (!session) return null;
    this.flush(session);
    const { screen } = session;
    if (screen && (wantScreen || screen.isFullScreen())) return { text: screen.text(), isScreen: true };
    return { text: plainText(session.buffer).trimEnd(), isScreen: false };
  }

  resize(termId: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(termId);
    if (!session?.running) return false;
    session.cols = clamp(cols, 20, 500, 120);
    session.rows = clamp(rows, 5, 200, 35);
    session.screen?.resize(session.cols, session.rows);
    session.pty.resize(session.cols, session.rows);
    return true;
  }

  kill(termId: string): boolean {
    const session = this.sessions.get(termId);
    if (!session) return false;
    this.sessions.delete(termId);
    if (session.driverTimer) clearTimeout(session.driverTimer);
    if (session.programTimer) clearTimeout(session.programTimer);
    session.screen?.free();
    session.screen = null;
    if (session.running) {
      session.pty.kill();
      // A process that ignores the hangup must not outlive its tab.
      setTimeout(() => {
        if (session.running) session.pty.kill("SIGKILL");
      }, 2000).unref();
    }
    return true;
  }

  killAll(): void {
    for (const session of this.sessions.values()) if (session.running) session.pty.kill();
    this.sessions.clear();
  }

  snapshot(termId: string, attach = false): ForkTerminalSnapshot {
    const session = this.sessions.get(termId);
    if (session) this.flush(session);
    // From here on the tab answers the program, so nothing is answered twice.
    if (session && attach) session.attached = true;
    return {
      exists: Boolean(session),
      running: session?.running ?? false,
      exitCode: session?.exitCode ?? null,
      targetLabel: session?.targetLabel ?? "",
      cwd: session?.cwd ?? "",
      buffer: session?.buffer ?? "",
      seq: session?.seq ?? 0,
      cols: session?.cols ?? 0,
      rows: session?.rows ?? 0,
      program: session?.program ?? "",
      busy: session ? isBusy(session) : false,
      driver: session?.driver ?? null,
    };
  }

  list() {
    return [...this.sessions.values()].map(
      ({ termId, targetId, targetLabel, cwd, running, exitCode, startedAt, program, driver }) => ({
        termId,
        targetId,
        targetLabel,
        cwd,
        running,
        exitCode,
        startedAt,
        program,
        driver,
      }),
    );
  }
}
