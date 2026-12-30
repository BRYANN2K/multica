// Runs the app of a pull request: its exact commit in a folder of its own, with
// its own ports and data. Nothing is shared with the person's checkout, and it
// gets none of the app's environment, so it cannot reach a real database by
// accident. The folder stays between two runs, and so does its data.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm, stat, utimes } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ForkKeptRun, ForkRun, ForkRunPhase, ForkRunRequest } from "../../shared/fork-runs";
import { gitLine, runGit } from "./git";
import { TERMINAL_PATH } from "./terminal-targets";

const LOG_CHARS = 200_000;
const READY_MS = 180_000;
/** Folders nobody started for this long are removed. */
const KEEP_MS = 7 * 24 * 60 * 60_000;
const FIRST_PORT = 4700;
const SLOW = { timeoutMs: 180_000 };

/** Each lock file with the command that installs from it. */
const MANAGERS: [file: string, command: string, install: string[]][] = [
  ["bun.lock", "bun", ["install", "--frozen-lockfile"]],
  ["bun.lockb", "bun", ["install", "--frozen-lockfile"]],
  ["pnpm-lock.yaml", "pnpm", ["install", "--frozen-lockfile"]],
  ["yarn.lock", "yarn", ["install", "--immutable"]],
  ["package-lock.json", "npm", ["ci"]],
];

/** The command that installs what a folder needs, as its lock file says. */
export function installerOf(cwd: string): [command: string, ...args: string[]] {
  const [, command = "npm", args = ["install"]] = MANAGERS.find(([file]) => existsSync(join(cwd, file))) ?? [];
  return [command, ...args];
}

/** Every command an installer may start. */
export const PACKAGE_MANAGERS = [...new Set(MANAGERS.map(([, command]) => command))];

/** How long one of the two servers is waited for once the other is there. */
const SECOND_MS = 12_000;

/**
 * Starts a command that never outlives the app: when the app goes, however it
 * goes, the pipe it holds closes and the whole group is told to end.
 */
export const GUARD = 'exec 3<&0; "$@" </dev/null & app=$!; { cat <&3 >/dev/null; kill -TERM 0; } & wait $app';

interface Live extends ForkRun {
  log: string;
  child: ChildProcess | null;
  port: number;
  usedAt: number;
  /** Settles once nothing of this start is left working in the folder. */
  done: Promise<void>;
}

// eslint-disable-next-line no-control-regex -- the colours a terminal would draw
export const plainText = (output: string): string => output.replace(/\u001b\[[\d;?]*[A-Za-z]|\r/g, "");

/** The address a dev server prints, when it prints one. */
export const printedAddress = (log: string): string | null =>
  /\bLocal:?\s+(https?:\/\/(?:localhost|127\.0\.0\.1):\d+)/i.exec(plainText(log))?.[1] ?? null;

const folderName = (key: string) => key.replace(/[^\w.-]+/g, "-");

const canListen = (port: number, host: string) =>
  new Promise<boolean>((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen(port, host, () => server.close(() => done(true)));
  });
/** `localhost` is either address: a server on one of them is enough. */
const isFree = async (port: number) => (await canListen(port, "127.0.0.1")) && (await canListen(port, "::1"));

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const sizeOf = (path: string) =>
  new Promise<number>((done) =>
    // Part of it may vanish while it is counted: what was counted is still right.
    execFile("/usr/bin/du", ["-sk", path], { timeout: 30_000 }, (_error, out) => done((Number.parseInt(out, 10) || 0) * 1024)),
  );

const isListening = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ port, host: "localhost" });
    socket.once("connect", () => done(true)).once("error", () => done(false));
    socket.once("connect", () => socket.destroy());
  });

async function answersWithPage(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { headers: { Accept: "text/html" }, signal: AbortSignal.timeout(3000) });
    await response.body?.cancel();
    return response.ok && (response.headers.get("content-type") ?? "").includes("text/html");
  } catch {
    return false;
  }
}

/** Puts a commit of the repository at `root` in a folder of its own. */
export async function checkOut(root: string, cwd: string, sha: string): Promise<void> {
  const folder = dirname(cwd);
  await mkdir(folder, { recursive: true });
  if (!existsSync(join(cwd, ".git"))) {
    // Shares the objects of the repository it comes from, and writes nothing there.
    await rm(cwd, { recursive: true, force: true });
    await runGit(folder, ["clone", "--quiet", "--shared", "--no-checkout", "--", root, cwd], SLOW);
    // A cache may hold only some files: the others come from where it got its own.
    for (const name of ["url", "promisor", "partialclonefilter"]) {
      const value = await gitLine(root, ["config", "--get", `remote.origin.${name}`]);
      if (value) await runGit(cwd, ["config", `remote.origin.${name}`, value]);
    }
  }
  await runGit(cwd, ["-c", "core.hooksPath=/dev/null", "checkout", "--quiet", "--force", "--detach", sha], SLOW);
}

export class PullRuns {
  private readonly runs = new Map<string, Live>();

  constructor(
    private readonly onChange: (runs: ForkRun[]) => void,
    private readonly folder = join(homedir(), ".multica", "pull-runs"),
  ) {}

  list(): ForkRun[] {
    return [...this.runs.values()].map(({ key, sha, phase, url, startedAt, reason }) => ({
      key,
      sha,
      phase,
      url,
      startedAt,
      reason,
    }));
  }

  log = (key: string): string => plainText(this.runs.get(key)?.log ?? "");

  async can(root: string, sha: string): Promise<boolean> {
    try {
      const manifest = JSON.parse(await runGit(root, ["show", `${sha}:package.json`])) as { scripts?: { dev?: string } };
      return Boolean(manifest.scripts?.dev);
    } catch {
      return false;
    }
  }

  async start({ key, root, sha }: ForkRunRequest): Promise<void> {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("Not a commit");
    const before = this.runs.get(key);
    let finish = () => {};
    const run: Live = {
      key,
      sha,
      phase: "code",
      url: "",
      startedAt: Date.now(),
      reason: "",
      log: "",
      child: null,
      port: 0,
      usedAt: Date.now(),
      done: new Promise((done) => (finish = done)),
    };
    this.runs.set(key, run);
    this.changed();
    try {
      if (before) {
        await this.end(before);
        await before.done;
      }
      if (this.isCurrent(run)) await this.bringUp(run, root);
    } catch (error) {
      if (this.isCurrent(run)) await this.settle(run, "failed", error instanceof Error ? error.message : String(error));
    } finally {
      finish();
    }
  }

  async stop(key: string, reason = ""): Promise<void> {
    const run = this.runs.get(key);
    if (run) await this.settle(run, "stopped", reason);
  }

  /** Stops what no page is open on. `open` is the address of every page on screen or in a tab. */
  async sweep(open: string[], idleMinutes: number): Promise<void> {
    const origins = new Set(open.map((url) => URL.parse(url)?.origin));
    for (const run of this.runs.values()) {
      if (run.phase !== "running") continue;
      if (origins.has(new URL(run.url).origin)) run.usedAt = Date.now();
      else if (idleMinutes > 0 && Date.now() - run.usedAt > idleMinutes * 60_000) {
        await this.stop(run.key, `Stopped after ${idleMinutes} minutes without a visit`);
      }
    }
  }

  /** Make room: what nobody ran for a week starts from nothing next time. */
  async tidy(): Promise<void> {
    const running = new Set([...this.runs.keys()].map(folderName));
    for (const name of await readdir(this.folder).catch(() => [] as string[])) {
      const path = join(this.folder, name);
      const age = Date.now() - ((await stat(path).catch(() => null))?.mtimeMs ?? Date.now());
      if (age > KEEP_MS && !running.has(name)) await rm(path, { recursive: true, force: true });
    }
  }

  async kept(): Promise<ForkKeptRun[]> {
    const names = await readdir(this.folder).catch(() => [] as string[]);
    const found = await Promise.all(
      names.map(async (name): Promise<ForkKeptRun | null> => {
        const path = join(this.folder, name);
        const about = await stat(path).catch(() => null);
        if (!about?.isDirectory()) return null;
        const [, repo = name, number] = /^(.+)-(\d+)$/.exec(name) ?? [];
        return {
          name,
          label: number ? `${repo} #${number}` : name,
          bytes: await sizeOf(path),
          usedAt: about.mtimeMs,
          inUse: this.isUp(name),
        };
      }),
    );
    return found.filter((run) => run !== null).sort((a, b) => b.usedAt - a.usedAt);
  }

  async remove(name: string): Promise<void> {
    if (!/^[\w-][\w.-]*$/.test(name)) throw new Error("Not a folder of a pull request");
    if (this.isUp(name)) throw new Error("Stop it first");
    await rm(join(this.folder, name), { recursive: true, force: true });
  }

  private isUp = (name: string) =>
    [...this.runs.values()].some(({ key, phase }) => folderName(key) === name && phase !== "stopped" && phase !== "failed");

  endAll(): void {
    for (const run of this.runs.values()) this.signal(run, "SIGTERM");
  }

  private isCurrent = (run: Live) => this.runs.get(run.key) === run && run.phase !== "stopped";

  private changed = () => this.onChange(this.list());

  private enter(run: Live, phase: ForkRunPhase): void {
    run.phase = phase;
    this.changed();
  }

  private async settle(run: Live, phase: "failed" | "stopped", reason: string): Promise<void> {
    run.phase = phase;
    run.reason = reason;
    run.url = "";
    this.changed();
    await this.end(run);
  }

  /** To the command and everything it started. False once none of it is left. */
  private signal({ child }: Live, signal: NodeJS.Signals | 0): boolean {
    try {
      return Boolean(child?.pid) && process.kill(-child!.pid!, signal);
    } catch {
      return false;
    }
  }

  private async end(run: Live): Promise<void> {
    // Time to write its data down before it is forced.
    let left = this.signal(run, "SIGTERM");
    for (let i = 0; left && i < 80; i++) {
      await pause(100);
      left = this.signal(run, 0);
    }
    if (left) this.signal(run, "SIGKILL");
  }

  private launch(run: Live, cwd: string, command: string[], env: Record<string, string> = {}): ChildProcess {
    run.log += `${run.log ? "\n" : ""}$ ${command.join(" ")}\n`;
    const child = spawn("/bin/sh", ["-c", GUARD, "sh", ...command], {
      cwd,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        HOME: homedir(),
        USER: process.env.USER ?? "",
        LANG: process.env.LANG ?? "en_US.UTF-8",
        TMPDIR: process.env.TMPDIR ?? "/tmp",
        PATH: [process.env.PATH, join(homedir(), ".bun", "bin"), TERMINAL_PATH].filter(Boolean).join(":"),
        // Dev servers open the default browser on their own otherwise.
        BROWSER: "none",
        ...env,
      },
    });
    const keep = (chunk: Buffer) => (run.log = (run.log + chunk.toString("utf-8")).slice(-LOG_CHARS));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.stdin.on("error", () => {});
    child.on("error", (error) => (run.log += `${error.message}\n`));
    run.child = child;
    return child;
  }

  private exit = (child: ChildProcess) =>
    new Promise<number>((done) => {
      child.once("exit", (code) => done(code ?? 1));
      child.once("error", () => done(1));
    });

  private async bringUp(run: Live, root: string): Promise<void> {
    const cwd = join(this.folder, folderName(run.key));
    await checkOut(root, cwd, run.sha);
    await utimes(cwd, new Date(), new Date());
    if (!this.isCurrent(run)) return;

    const install = installerOf(cwd);
    const [manager] = install;
    this.enter(run, "install");
    const installer = this.launch(run, cwd, install);
    const code = await this.exit(installer);
    if (!this.isCurrent(run)) return;
    if (code !== 0) throw new Error(`${manager} ${install[1]} failed`);

    // Two ports: most projects have one server, some have one for the pages and
    // one behind them. Vite reads its own name, everything else reads PORT.
    let port = FIRST_PORT;
    const isTaken = () => [...this.runs.values()].some((other) => other !== run && other.port === port);
    while (isTaken() || !(await isFree(port)) || !(await isFree(port + 1)) || isTaken()) port += 2;
    if (!this.isCurrent(run)) return;
    run.port = port;
    this.enter(run, "start");
    run.log = "";
    const app = this.launch(run, cwd, [manager, "run", "dev"], { VITE_PORT: String(port), PORT: String(port + 1) });
    const ended = this.exit(app);
    let gone = false;
    void ended.then(() => (gone = true));

    const since = Date.now();
    while (!run.url) {
      if (!this.isCurrent(run)) return;
      if (gone) throw new Error("It stopped while starting");
      if (Date.now() - since > READY_MS) throw new Error("It did not answer within 3 minutes");
      const pages: (string | null)[] = [printedAddress(run.log), `http://localhost:${port}`];
      if (Date.now() - since > SECOND_MS) pages.push(`http://localhost:${port + 1}`);
      for (const page of pages) if (!run.url && page && (await answersWithPage(page))) run.url = page;
      await pause(400);
    }
    // The page without what is behind it opens on errors.
    const shown = Date.now();
    while (this.isCurrent(run) && !gone && Date.now() - shown < SECOND_MS && !(await isListening(port + 1))) await pause(200);
    if (!this.isCurrent(run)) {
      run.url = "";
      return;
    }
    run.usedAt = Date.now();
    this.enter(run, "running");
    void ended.then(() => {
      if (this.isCurrent(run) && run.phase === "running") void this.settle(run, "failed", "It stopped by itself");
    });
  }
}
