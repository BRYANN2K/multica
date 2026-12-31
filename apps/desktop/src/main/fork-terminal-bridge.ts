// Terminals of the fork's workbench: IPC for the tabs people use, and HTTP
// endpoints on the localhost agent bridge so `multica-terminal` can open,
// type into, read and close the same sessions.

import { app, BrowserWindow, ipcMain } from "electron";
import { randomBytes } from "node:crypto";
import type http from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  FORK_TERMINAL_ADD_TARGET,
  FORK_TERMINAL_APPEARANCE,
  FORK_TERMINAL_CLOSE_TAB_EVENT,
  FORK_TERMINAL_DATA_EVENT,
  FORK_TERMINAL_EXIT_EVENT,
  FORK_TERMINAL_GET_BUFFER,
  FORK_TERMINAL_HOLD,
  FORK_TERMINAL_KILL,
  FORK_TERMINAL_LIST_PODS,
  FORK_TERMINAL_LIST_TARGETS,
  FORK_TERMINAL_OPEN_TAB_EVENT,
  FORK_TERMINAL_REMOVE_TARGET,
  FORK_TERMINAL_RESIZE,
  FORK_TERMINAL_SPAWN,
  FORK_TERMINAL_STATE_EVENT,
  FORK_TERMINAL_WRITE,
  type ForkTerminalAppearance,
  type ForkTerminalSpawnRequest,
} from "../shared/fork-workbench";
import { readTerminalAppearance } from "./fork/terminal-appearance";
import { encodeKeys } from "./fork/terminal-keys";
import { openScreen } from "./fork/terminal-screen";
import { TerminalSessions, type AgentWrite, type SpawnPty } from "./fork/terminal-sessions";
import {
  addCustomTarget,
  listInstantTargets,
  listPods,
  removeCustomTarget,
  resolveTarget,
} from "./fork/terminal-targets";

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload);
  }
}

let loadedSpawn: SpawnPty | null = null;

/**
 * Staged by scripts/bundle-pty.mjs; `asarUnpack` keeps its files on disk. Load
 * it by its path inside the archive: node-pty turns `app.asar` into
 * `app.asar.unpacked` itself to find its helper, and doing it here as well
 * would point it at a folder that does not exist.
 */
const spawnPty: SpawnPty = (...args) => {
  if (!loadedSpawn) {
    const dir = join(app.getAppPath(), "resources", "node-pty");
    const require = createRequire(join(dir, "package.json"));
    loadedSpawn = (require(dir) as { spawn: SpawnPty }).spawn;
  }
  return loadedSpawn(...args);
};

let appearance: Promise<ForkTerminalAppearance | null> | null = null;

const sessions = new TerminalSessions({
  spawn: spawnPty,
  resolveTarget,
  onData: (event) => broadcast(FORK_TERMINAL_DATA_EVENT, event),
  onExit: (event) => broadcast(FORK_TERMINAL_EXIT_EVENT, event),
  onState: (event) => broadcast(FORK_TERMINAL_STATE_EVENT, event),
  openScreen: async (cols, rows) => openScreen(cols, rows, (await (appearance ??= readTerminalAppearance()))?.colors),
});

let getMainWindow: () => BrowserWindow | null = () => null;

function tellWindow(channel: string, payload: unknown): void {
  const window = getMainWindow();
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

export function setupForkTerminalBridge(getWindow: () => BrowserWindow | null): void {
  getMainWindow = getWindow;
  app.on("will-quit", () => sessions.killAll());

  ipcMain.handle(FORK_TERMINAL_LIST_TARGETS, () => listInstantTargets());
  ipcMain.handle(FORK_TERMINAL_LIST_PODS, () => listPods());
  ipcMain.handle(FORK_TERMINAL_ADD_TARGET, (_event, req: { label: string; commandLine: string }) =>
    addCustomTarget(req.label, req.commandLine),
  );
  ipcMain.handle(FORK_TERMINAL_REMOVE_TARGET, (_event, id: string) => removeCustomTarget(id));
  ipcMain.handle(FORK_TERMINAL_SPAWN, (_event, req: ForkTerminalSpawnRequest) => sessions.spawn(req, true));
  ipcMain.handle(FORK_TERMINAL_GET_BUFFER, (_event, termId: string) => sessions.snapshot(termId, true));
  ipcMain.handle(FORK_TERMINAL_APPEARANCE, () => (appearance = readTerminalAppearance()));
  ipcMain.handle(FORK_TERMINAL_KILL, (_event, termId: string) => ({ ok: sessions.kill(termId) }));
  // Keystrokes and resizes need no answer; a reply per key would only add traffic.
  ipcMain.on(FORK_TERMINAL_WRITE, (_event, req: { termId: string; data: string }) => {
    sessions.write(req.termId, req.data);
  });
  ipcMain.on(FORK_TERMINAL_RESIZE, (_event, req: { termId: string; cols: number; rows: number }) => {
    sessions.resize(req.termId, req.cols, req.rows);
  });
  ipcMain.on(FORK_TERMINAL_HOLD, (_event, req: { termId: string; held: boolean }) => {
    sessions.hold(req.termId, req.held);
  });
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const lastLines = (output: string, count: number) => output.split("\n").slice(-count).join("\n");

const HELD =
  "A person has taken this terminal. Do not type. Wait with `multica-terminal wait --id <id> --control`, then read the screen again.";

/** Handles `/terminals*` on the 127.0.0.1 agent bridge. False when the path is not one of ours. */
export async function handleTerminalBridgeRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  body: Record<string, unknown>,
  sendJson: (res: http.ServerResponse, status: number, payload: unknown) => void,
): Promise<boolean> {
  if (!url.pathname.startsWith("/terminals")) return false;
  const reply = (status: number, payload: unknown) => {
    sendJson(res, status, payload);
    return true;
  };
  const notFound = () => reply(404, { ok: false, error: "Terminal not found" });
  const termId = text(body.id) || url.searchParams.get("id") || "";
  // The daemon names the agent in its environment and the command passes it on.
  const agent = (text(body.agent) || url.searchParams.get("agent") || "").slice(0, 80);
  const typed = (result: AgentWrite) => {
    if (result === "held") return reply(423, { ok: false, error: HELD });
    return result === "sent"
      ? reply(200, { ok: true, termId })
      : reply(404, { ok: false, error: "Terminal not found or exited" });
  };

  switch (`${req.method} ${url.pathname}`) {
    case "GET /terminals/targets": {
      const [instant, pods] = await Promise.all([listInstantTargets(), listPods()]);
      return reply(200, { ok: true, targets: [...instant, ...pods] });
    }
    case "GET /terminals":
      return reply(200, { ok: true, terminals: sessions.list() });

    case "POST /terminals/create": {
      const id = `term-${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`;
      const targetId = text(body.target) || "local";
      const spawned = await sessions.spawn({
        termId: id,
        targetId,
        cwd: text(body.cwd) || undefined,
        initialCommand: text(body.cmd) || undefined,
      });
      if (!spawned.ok) return reply(400, spawned);
      sessions.touch(id, agent);
      tellWindow(FORK_TERMINAL_OPEN_TAB_EVENT, {
        termId: id,
        targetId,
        title: spawned.targetLabel,
        cwd: spawned.cwd,
        ...(agent && { agent }),
      });
      return reply(200, spawned);
    }

    case "POST /terminals/send": {
      // Enter is a carriage return: shells forgive a newline, full-screen programs do not.
      const input = (typeof body.input === "string" ? body.input : "").replace(/\r?\n/g, "\r");
      return typed(await sessions.agentWrite(termId, agent, [input]));
    }

    case "POST /terminals/keys": {
      const names = Array.isArray(body.keys) ? body.keys.filter((key): key is string => typeof key === "string") : [];
      const keys = encodeKeys(names, sessions.usesApplicationCursor(termId));
      if (!keys?.length) return reply(400, { ok: false, error: "Unknown key. Try enter, esc, tab, up, down, ctrl-c or a letter" });
      return typed(await sessions.agentWrite(termId, agent, keys));
    }

    case "POST /terminals/release":
      return sessions.release(termId) ? reply(200, { ok: true, termId }) : notFound();

    case "GET /terminals/read": {
      const snapshot = sessions.snapshot(termId);
      const readable = sessions.readable(termId, url.searchParams.get("screen") === "1");
      if (!readable) return notFound();
      if (agent) sessions.keepDriver(termId);
      const lines = Math.max(1, Math.min(Number(url.searchParams.get("lines")) || 120, 5000));
      return reply(200, {
        ok: true,
        termId,
        running: snapshot.running,
        exitCode: snapshot.exitCode,
        targetLabel: snapshot.targetLabel,
        program: snapshot.program,
        driver: snapshot.driver,
        screen: readable.isScreen,
        output: readable.isScreen ? readable.text : lastLines(readable.text, lines),
      });
    }

    case "POST /terminals/wait": {
      let match: RegExp | null = null;
      try {
        match = text(body.match) ? new RegExp(text(body.match), "m") : null;
      } catch {
        return reply(400, { ok: false, error: "`match` is not a valid regular expression" });
      }
      const control = body.control === true;
      const deadline = Date.now() + Math.min(Number(body.timeout) || 15_000, 60_000);
      for (;;) {
        const snapshot = sessions.snapshot(termId);
        const output = sessions.readable(termId)?.text;
        if (output === undefined) return notFound();
        if (agent) sessions.keepDriver(termId);
        if (control ? !sessions.isHeld(termId) : match ? match.test(output) : !snapshot.running) {
          return reply(200, {
            ok: true,
            termId,
            matched: true,
            running: snapshot.running,
            exitCode: snapshot.exitCode,
            tail: lastLines(output, 40),
          });
        }
        // Nothing more will ever be printed, so waiting out the clock is pointless.
        if (!snapshot.running) {
          return reply(410, { ok: false, error: "The process exited before the text appeared" });
        }
        if (Date.now() >= deadline) {
          return reply(408, { ok: false, error: control ? "The person still has the terminal. Wait again." : "Timed out waiting for terminal output" });
        }
        await new Promise((done) => setTimeout(done, 150));
      }
    }

    case "POST /terminals/close": {
      if (!sessions.kill(termId)) return notFound();
      tellWindow(FORK_TERMINAL_CLOSE_TAB_EVENT, { termId });
      return reply(200, { ok: true, closedTermId: termId });
    }
  }
  return false;
}
