// Where the command of a promise runs. macOS keeps it in one folder: it reads
// neither the person's files nor their keychain, writes nowhere else, opens no
// app and gets none of this app's environment. Agents wrote these commands.

import { spawn } from "node:child_process";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { gitLine } from "./git";
import { GUARD, PACKAGE_MANAGERS } from "./pull-runs";
import { TERMINAL_PATH } from "./terminal-targets";

/** A command that takes longer has hung. */
const COMMAND_MS = 10 * 60_000;
const OUTPUT_CHARS = 4000;

const PATH = [process.env.PATH, join(homedir(), ".bun", "bin"), TERMINAL_PATH].filter(Boolean).join(delimiter);

export interface Box {
  /** Holds the code, a home and a place for temporary files. */
  folder: string;
  code: string;
  profile: string;
}

export interface Outcome {
  ok: boolean;
  output: string;
}

const quoted = (path: string) => `"${path.replace(/["\\]/g, "\\$&")}"`;
const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** Tools a person installed in their home: they are read, not their neighbours. */
async function toolsIn(home: string): Promise<string[]> {
  const found = new Set<string>();
  for (const folder of new Set(PATH.split(delimiter))) {
    for (const tool of ["node", ...PACKAGE_MANAGERS]) {
      const real = await realpath(join(folder, tool)).catch(() => "");
      if (!inside(real, home)) continue;
      const bin = dirname(real);
      const install = dirname(bin);
      // `~/.local/bin/node` stands beside everything else a person keeps there.
      const alone = basename(bin) === "bin" && install !== home && dirname(install) !== home;
      const named = basename(install) === `.${tool}`;
      found.add(alone || named ? install : real);
    }
  }
  return [...found];
}

/** The folders from the person's home down to `folder`. */
function above(folder: string, home: string): string[] {
  const found: string[] = [];
  for (let at = dirname(folder); inside(at, home); at = dirname(at)) found.push(at);
  return found;
}

/** The folders `code` borrows its commits from. */
async function objectsOf(code: string): Promise<string[]> {
  const own = await gitLine(code, ["rev-parse", "--absolute-git-dir"]);
  const lent = own && (await readFile(join(own, "objects", "info", "alternates"), "utf-8").catch(() => ""));
  return Promise.all((lent || "").split("\n").filter(Boolean).map((path) => realpath(path).catch(() => path)));
}

export async function makeBox(folder: string, home = homedir()): Promise<Box> {
  await Promise.all(["home", "tmp"].map((name) => mkdir(join(folder, name), { recursive: true })));
  const real = await realpath(folder);
  const person = await realpath(home);
  const code = join(real, "code");
  const read = [...(await toolsIn(person)), ...(await objectsOf(code))];
  const profile = [
    "(version 1)",
    "(allow default)",
    `(deny file-read* (subpath ${quoted(person)}))`,
    `(allow file-read-metadata (subpath ${quoted(person)}))`,
    // Some tools list the folders above theirs. They see names there, and open nothing.
    ...above(real, person).map((path) => `(allow file-read* (literal ${quoted(path)}))`),
    ...read.map((path) => `(allow file-read* (subpath ${quoted(path)}))`),
    "(deny file-write*)",
    '(allow file-write* (subpath "/dev"))',
    `(allow file-read* file-write* (subpath ${quoted(real)}))`,
    // This app runs git in the folder: its settings are not the command's to change.
    `(deny file-write* (subpath ${quoted(join(code, ".git"))}))`,
    '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))',
    "(deny signal)",
    "(allow signal (target same-sandbox))",
    "(deny appleevent-send)",
    "(deny lsopen)",
  ].join("\n");
  return { folder: real, code, profile };
}

export function runInBox(box: Box, command: string[], signal: AbortSignal): Promise<Outcome> {
  return new Promise((done) => {
    let output = "";
    const child = spawn("/bin/sh", ["-c", GUARD, "sh", "/usr/bin/sandbox-exec", "-p", box.profile, ...command], {
      cwd: box.code,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        HOME: join(box.folder, "home"),
        TMPDIR: join(box.folder, "tmp"),
        PATH,
        LANG: process.env.LANG ?? "en_US.UTF-8",
        CI: "1",
        BROWSER: "none",
      },
    });
    const end = (ok: boolean) => {
      clearTimeout(limit);
      signal.removeEventListener("abort", stop);
      // What the command left behind goes with it.
      kill();
      done({ ok, output });
    };
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // Nothing of it is left.
      }
    };
    const stop = () => kill();
    const limit = setTimeout(() => {
      output += `\nStopped after ${COMMAND_MS / 60_000} minutes`;
      kill();
    }, COMMAND_MS);
    const keep = (chunk: Buffer) => (output = (output + chunk.toString("utf-8")).slice(-OUTPUT_CHARS));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.stdin.on("error", () => {});
    child.once("error", (error) => {
      output += error.message;
      end(false);
    });
    child.once("exit", (code) => end(code === 0));
    if (signal.aborted) kill();
    else signal.addEventListener("abort", stop, { once: true });
  });
}
