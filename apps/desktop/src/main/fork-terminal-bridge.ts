// Fork-only Dynamic Interactive Terminal Manager + Agent Bridge for Multica Desktop.
//
// Zero hardcoded hosts/pods: dynamically discovers:
//   1. Local shell (/bin/zsh on macOS)
//   2. Running Kubernetes pods from ~/.kube/*.yaml (via kubectl)
//   3. SSH hosts from ~/.ssh/config (excluding github.com / wildcards)
//   4. Custom user targets saved in ~/.multica/terminal-targets.json
//
// Uses Python 3's built-in `pty` module for a true POSIX PTY (colors, resize,
// Ctrl+C, kubectl exec -it, ssh, vim) with zero native node-pty compilation.
// Exposes both Electron IPC (for human xterm.js tabs) and HTTP endpoints on the
// localhost-only bridge (so agents can create/send/read/wait/close terminals).

import { BrowserWindow, ipcMain } from "electron";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import type http from "node:http";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import {
  FORK_TERMINAL_ADD_TARGET,
  FORK_TERMINAL_CLOSE_TAB_EVENT,
  FORK_TERMINAL_DATA_EVENT,
  FORK_TERMINAL_EXIT_EVENT,
  FORK_TERMINAL_GET_BUFFER,
  FORK_TERMINAL_KILL,
  FORK_TERMINAL_LIST_TARGETS,
  FORK_TERMINAL_OPEN_TAB_EVENT,
  FORK_TERMINAL_RESIZE,
  FORK_TERMINAL_SPAWN,
  FORK_TERMINAL_WRITE,
  type ForkTerminalSpawnRequest,
  type ForkTerminalSpawnResult,
  type ForkTerminalTarget,
} from "../shared/fork-workbench";

const execFileAsync = promisify(execFile);
const CUSTOM_TARGETS_PATH = join(homedir(), ".multica", "terminal-targets.json");
const MAX_BUFFER_CHARS = 120_000;
const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))/g;

// Pure stdlib Python 3 POSIX PTY shim: reads JSON commands on stdin
// ({"t":"i","d":"..."} input, {"t":"r","c":120,"r":35} resize) and writes
// base64-encoded PTY output lines ("O:<b64>\n") on stdout.
const PYTHON_PTY_SHIM = `
import base64, fcntl, json, os, pty, select, signal, struct, sys, termios

argv = json.loads(sys.argv[1])
cols = int(sys.argv[2])
rows = int(sys.argv[3])

pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)

def set_size(r, c):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
    except OSError:
        pass

set_size(rows, cols)
stdin_fd = sys.stdin.fileno()
in_buf = b""

try:
    while True:
        rlist, _, _ = select.select([fd, stdin_fd], [], [], 0.25)
        if fd in rlist:
            try:
                data = os.read(fd, 8192)
            except OSError:
                break
            if not data:
                break
            sys.stdout.write("O:" + base64.b64encode(data).decode("ascii") + "\\n")
            sys.stdout.flush()
        if stdin_fd in rlist:
            chunk = os.read(stdin_fd, 8192)
            if not chunk:
                break
            in_buf += chunk
            while b"\\n" in in_buf:
                line, in_buf = in_buf.split(b"\\n", 1)
                if not line:
                    continue
                try:
                    msg = json.loads(line.decode("utf-8"))
                    if msg.get("t") == "i":
                        os.write(fd, msg["d"].encode("utf-8"))
                    elif msg.get("t") == "r":
                        set_size(int(msg["r"]), int(msg["c"]))
                except Exception:
                    pass
        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            break
finally:
    try:
        os.kill(pid, signal.SIGHUP)
    except OSError:
        pass
    try:
        os.close(fd)
    except OSError:
        pass
`;

interface TerminalSession {
  termId: string;
  target: ForkTerminalTarget;
  cwd: string;
  proc: ChildProcessWithoutNullStreams;
  rawBuffer: string;
  running: boolean;
  exitCode: number | null;
  startedAt: number;
}

const sessions = new Map<string, TerminalSession>();
let windowGetter: () => BrowserWindow | null = () => null;

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

async function loadCustomTargets(): Promise<ForkTerminalTarget[]> {
  try {
    const raw = await readFile(CUSTOM_TARGETS_PATH, "utf-8");
    const parsed = JSON.parse(raw) as ForkTerminalTarget[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveCustomTargets(targets: ForkTerminalTarget[]): Promise<void> {
  await mkdir(join(homedir(), ".multica"), { recursive: true });
  await writeFile(CUSTOM_TARGETS_PATH, JSON.stringify(targets, null, 2) + "\n", "utf-8");
}

async function discoverK8sTargets(): Promise<ForkTerminalTarget[]> {
  const kubeDir = join(homedir(), ".kube");
  const targets: ForkTerminalTarget[] = [];
  let files: string[] = [];
  try {
    files = await readdir(kubeDir);
  } catch {
    return targets;
  }

  const kubeconfigs = files.filter((f) => f.endsWith(".yaml") || f.endsWith(".yml") || f === "config");
  for (const file of kubeconfigs) {
    const cfgPath = join(kubeDir, file);
    try {
      const st = await stat(cfgPath);
      if (!st.isFile()) continue;
    } catch {
      continue;
    }
    const clusterName = basename(file).replace(/\.(yaml|yml)$/, "");
    try {
      const { stdout } = await execFileAsync(
        "kubectl",
        [
          "--kubeconfig",
          cfgPath,
          "get",
          "pods",
          "-A",
          "--field-selector=status.phase=Running",
          "-o",
          "jsonpath={range .items[*]}{.metadata.namespace}/{.metadata.name}{\"\\n\"}{end}",
        ],
        {
          timeout: 3500,
          env: {
            ...process.env,
            PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ""}`,
          },
        },
      );
      const pods = stdout
        .split("\n")
        .map((s) => s.trim())
        .filter((p) => {
          if (!p) return false;
          const ns = p.split("/")[0] ?? "";
          // Filter out system plumbing pods so interactive/app pods show up cleanly first
          return !["kube-system", "kube-public", "kube-node-lease", "cert-manager"].includes(ns);
        });
      // Prioritize stateful/dev pods like orca, multica, openbot, hermes, etc.
      pods.sort((a, b) => {
        const prio = (s: string) =>
          /^(orca|multica|openbot|hermes|t3code)\//.test(s) ? 0 : 1;
        return prio(a) - prio(b) || a.localeCompare(b);
      });
      for (const podRef of pods.slice(0, 20)) {
        const [ns, pod] = podRef.split("/");
        if (!ns || !pod) continue;
        targets.push({
          id: `k8s:${clusterName}:${ns}:${pod}`,
          label: `K8s (${clusterName}) · ${ns}/${pod}`,
          kind: "k8s",
          detail: `kubectl exec -it -n ${ns} ${pod}`,
          command: "kubectl",
          args: [
            "--kubeconfig",
            cfgPath,
            "-n",
            ns,
            "exec",
            "-it",
            pod,
            "--",
            "sh",
            "-c",
            "if command -v bash >/dev/null 2>&1; then exec bash -l; else exec sh; fi",
          ],
        });
      }
    } catch {
      // Cluster unreachable or kubectl unavailable; skip silently
    }
  }
  return targets;
}

async function discoverSshTargets(): Promise<ForkTerminalTarget[]> {
  const sshConfigPath = join(homedir(), ".ssh", "config");
  const targets: ForkTerminalTarget[] = [];
  try {
    const raw = await readFile(sshConfigPath, "utf-8");
    const seen = new Set<string>();
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*Host\s+(.+)$/i);
      if (!m) continue;
      for (const alias of m[1]!.trim().split(/\s+/)) {
        if (!alias || alias.includes("*") || alias.includes("?") || alias === "github.com") {
          continue;
        }
        if (seen.has(alias)) continue;
        seen.add(alias);
        targets.push({
          id: `ssh:${alias}`,
          label: `SSH · ${alias}`,
          kind: "ssh",
          detail: `ssh ${alias}`,
          command: "ssh",
          args: [alias],
        });
      }
    }
  } catch {
    // no ssh config
  }
  return targets;
}

export async function listTerminalTargets(): Promise<ForkTerminalTarget[]> {
  const shell = process.env.SHELL || "/bin/zsh";
  const localTarget: ForkTerminalTarget = {
    id: "local",
    label: "Local (Mac)",
    kind: "local",
    detail: shell,
    command: shell,
    args: ["-l"],
    cwd: homedir(),
  };

  const [custom, k8s, ssh] = await Promise.all([
    loadCustomTargets(),
    discoverK8sTargets(),
    discoverSshTargets(),
  ]);

  return [localTarget, ...custom, ...k8s, ...ssh];
}

export async function spawnTerminalSession(
  req: ForkTerminalSpawnRequest,
): Promise<ForkTerminalSpawnResult> {
  const existing = sessions.get(req.termId);
  if (existing && existing.running) {
    return {
      ok: true,
      termId: existing.termId,
      targetLabel: existing.target.label,
      cwd: existing.cwd,
    };
  }

  const targets = await listTerminalTargets();
  const target =
    targets.find((t) => t.id === req.targetId) ??
    targets.find((t) => t.id === "local") ??
    targets[0];
  if (!target) {
    return { ok: false, termId: req.termId, error: "No terminal target available" };
  }

  const cwd = req.cwd || target.cwd || homedir();
  const cols = Math.max(20, Math.min(Number(req.cols) || 120, 400));
  const rows = Math.max(5, Math.min(Number(req.rows) || 35, 160));
  const argv = [target.command, ...target.args];

  const cleanEnv: Record<string, string> = {
    HOME: homedir(),
    USER: process.env.USER || "user",
    LOGNAME: process.env.LOGNAME || process.env.USER || "user",
    SHELL: process.env.SHELL || "/bin/zsh",
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    LANG: process.env.LANG || "en_US.UTF-8",
    PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${join(homedir(), ".local", "bin")}`,
    ...(target.env ?? {}),
  };

  const proc = spawn("python3", ["-u", "-c", PYTHON_PTY_SHIM, JSON.stringify(argv), String(cols), String(rows)], {
    cwd,
    env: cleanEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const session: TerminalSession = {
    termId: req.termId,
    target,
    cwd,
    proc,
    rawBuffer: "",
    running: true,
    exitCode: null,
    startedAt: Date.now(),
  };
  sessions.set(req.termId, session);

  let stdoutLineBuf = "";
  proc.stdout.on("data", (chunk: Buffer) => {
    stdoutLineBuf += chunk.toString("utf-8");
    let idx: number;
    while ((idx = stdoutLineBuf.indexOf("\n")) !== -1) {
      const line = stdoutLineBuf.slice(0, idx);
      stdoutLineBuf = stdoutLineBuf.slice(idx + 1);
      if (line.startsWith("O:")) {
        const decoded = Buffer.from(line.slice(2), "base64").toString("utf-8");
        session.rawBuffer += decoded;
        if (session.rawBuffer.length > MAX_BUFFER_CHARS) {
          session.rawBuffer = session.rawBuffer.slice(-MAX_BUFFER_CHARS);
        }
        broadcast(FORK_TERMINAL_DATA_EVENT, { termId: req.termId, data: decoded });
      }
    }
  });

  proc.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf-8");
    session.rawBuffer += text;
    broadcast(FORK_TERMINAL_DATA_EVENT, { termId: req.termId, data: text });
  });

  proc.on("exit", (code) => {
    session.running = false;
    session.exitCode = code ?? 0;
    broadcast(FORK_TERMINAL_EXIT_EVENT, { termId: req.termId, exitCode: session.exitCode });
  });

  if (req.initialCommand) {
    setTimeout(() => {
      writeTerminal(req.termId, req.initialCommand + "\n");
    }, 500);
  }

  return {
    ok: true,
    termId: req.termId,
    targetLabel: target.label,
    cwd,
  };
}

export function writeTerminal(termId: string, data: string): boolean {
  const s = sessions.get(termId);
  if (!s || !s.running || !s.proc.stdin.writable) return false;
  s.proc.stdin.write(JSON.stringify({ t: "i", d: data }) + "\n");
  return true;
}

export function resizeTerminal(termId: string, cols: number, rows: number): boolean {
  const s = sessions.get(termId);
  if (!s || !s.running || !s.proc.stdin.writable) return false;
  s.proc.stdin.write(
    JSON.stringify({ t: "r", c: Math.max(20, Math.floor(cols)), r: Math.max(5, Math.floor(rows)) }) +
      "\n",
  );
  return true;
}

export function killTerminal(termId: string): boolean {
  const s = sessions.get(termId);
  if (!s) return false;
  if (s.running) {
    try {
      s.proc.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  sessions.delete(termId);
  return true;
}

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "").replace(/\r\n/g, "\n").replace(/\r/g, "");
}

export function setupForkTerminalBridge(getWindow: () => BrowserWindow | null): void {
  windowGetter = getWindow;

  ipcMain.handle(FORK_TERMINAL_LIST_TARGETS, () => listTerminalTargets());

  ipcMain.handle(FORK_TERMINAL_ADD_TARGET, async (_event, target: Omit<ForkTerminalTarget, "id">) => {
    const existing = await loadCustomTargets();
    const created: ForkTerminalTarget = {
      ...target,
      id: `custom:${Date.now().toString(36)}`,
      kind: target.kind || "custom",
    };
    await saveCustomTargets([...existing, created]);
    return { ok: true, target: created };
  });

  ipcMain.handle(FORK_TERMINAL_SPAWN, (_event, req: ForkTerminalSpawnRequest) =>
    spawnTerminalSession(req),
  );

  ipcMain.handle(FORK_TERMINAL_WRITE, (_event, req: { termId: string; data: string }) => ({
    ok: writeTerminal(req.termId, req.data),
  }));

  ipcMain.handle(
    FORK_TERMINAL_RESIZE,
    (_event, req: { termId: string; cols: number; rows: number }) => ({
      ok: resizeTerminal(req.termId, req.cols, req.rows),
    }),
  );

  ipcMain.handle(FORK_TERMINAL_KILL, (_event, termId: string) => ({
    ok: killTerminal(termId),
  }));

  ipcMain.handle(FORK_TERMINAL_GET_BUFFER, (_event, termId: string) => {
    const s = sessions.get(termId);
    return {
      running: s?.running ?? false,
      targetLabel: s?.target.label ?? "",
      cwd: s?.cwd ?? "",
      rawBuffer: s?.rawBuffer ?? "",
    };
  });
}

/** HTTP bridge handler mounted under `/terminals*` on the 127.0.0.1 agent bridge. */
export async function handleTerminalBridgeRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  body: Record<string, unknown>,
  sendJson: (res: http.ServerResponse, status: number, payload: unknown) => void,
): Promise<boolean> {
  const path = url.pathname;
  if (!path.startsWith("/terminals")) return false;

  if (req.method === "GET" && path === "/terminals/targets") {
    const targets = await listTerminalTargets();
    sendJson(res, 200, {
      ok: true,
      targets: targets.map((t) => ({ id: t.id, label: t.label, kind: t.kind, detail: t.detail })),
    });
    return true;
  }

  if (req.method === "GET" && path === "/terminals") {
    const list = [...sessions.values()].map((s) => ({
      termId: s.termId,
      targetId: s.target.id,
      targetLabel: s.target.label,
      cwd: s.cwd,
      running: s.running,
      exitCode: s.exitCode,
      startedAt: s.startedAt,
    }));
    sendJson(res, 200, { ok: true, terminals: list });
    return true;
  }

  if (req.method === "POST" && path === "/terminals/create") {
    const termId = `term-${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`;
    const targetId = typeof body.target === "string" && body.target.trim() ? body.target.trim() : "local";
    const cwd = typeof body.cwd === "string" && body.cwd.trim() ? body.cwd.trim() : undefined;
    const cmd = typeof body.cmd === "string" && body.cmd.trim() ? body.cmd.trim() : undefined;

    const spawned = await spawnTerminalSession({
      termId,
      targetId,
      cwd,
      initialCommand: cmd,
    });
    if (!spawned.ok) {
      sendJson(res, 400, spawned);
      return true;
    }

    const win = windowGetter();
    if (win && !win.isDestroyed()) {
      win.webContents.send(FORK_TERMINAL_OPEN_TAB_EVENT, {
        termId,
        targetId,
        title: spawned.targetLabel,
        cwd: spawned.cwd,
      });
    }
    sendJson(res, 200, spawned);
    return true;
  }

  const termId =
    (typeof body.id === "string" && body.id) || url.searchParams.get("id") || "";

  if (req.method === "POST" && path === "/terminals/send") {
    const input = typeof body.input === "string" ? body.input : "";
    const ok = writeTerminal(termId, input);
    sendJson(res, ok ? 200 : 404, ok ? { ok: true, termId } : { ok: false, error: "Terminal not found or exited" });
    return true;
  }

  if (req.method === "GET" && path === "/terminals/read") {
    const s = sessions.get(termId);
    if (!s) {
      sendJson(res, 404, { ok: false, error: "Terminal not found" });
      return true;
    }
    const maxLines = Math.max(1, Math.min(Number(url.searchParams.get("lines")) || 120, 2000));
    const clean = stripAnsi(s.rawBuffer);
    const lines = clean.split("\n").slice(-maxLines).join("\n");
    sendJson(res, 200, {
      ok: true,
      termId,
      running: s.running,
      exitCode: s.exitCode,
      targetLabel: s.target.label,
      output: lines,
    });
    return true;
  }

  if (req.method === "POST" && path === "/terminals/wait") {
    const s = sessions.get(termId);
    if (!s) {
      sendJson(res, 404, { ok: false, error: "Terminal not found" });
      return true;
    }
    const pattern = typeof body.match === "string" ? body.match : "";
    const timeoutMs = Math.min(Number(body.timeout) || 15_000, 60_000);
    const re = pattern ? new RegExp(pattern, "m") : null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const clean = stripAnsi(s.rawBuffer);
      if (re ? re.test(clean) : !s.running) {
        sendJson(res, 200, {
          ok: true,
          termId,
          matched: true,
          running: s.running,
          tail: clean.split("\n").slice(-40).join("\n"),
        });
        return true;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    sendJson(res, 408, { ok: false, error: "Timed out waiting for terminal output" });
    return true;
  }

  if (req.method === "POST" && path === "/terminals/close") {
    const ok = killTerminal(termId);
    const win = windowGetter();
    if (win && !win.isDestroyed()) {
      win.webContents.send(FORK_TERMINAL_CLOSE_TAB_EVENT, { termId });
    }
    sendJson(res, ok ? 200 : 404, { ok, closedTermId: termId });
    return true;
  }

  return false;
}
