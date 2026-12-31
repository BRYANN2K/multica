// Web servers running on this machine, to offer as browser destinations.

import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { ForkLocalServer } from "../../shared/fork-workbench";

const run = promisify(execFile);
/** Processes that serve web pages in development. */
const DEV_PROCESS = /^(node|bun|deno|python|ruby|php|java|go|main|vite|next|caddy|nginx|esbuild|astro|hugo)/i;
/** Ports a dev process listens on that no one browses: debuggers, databases. */
const NOT_WEB = new Set([9229, 5432, 6379, 3306, 27017]);

/** Parse `lsof -F pcn`: a `p` and `c` line per process, then its `n` addresses. */
export function parseLsof(out: string): { pid: string; command: string; port: number }[] {
  const found = new Map<number, { pid: string; command: string; port: number }>();
  let pid = "";
  let command = "";
  for (const line of out.split("\n")) {
    const value = line.slice(1);
    if (line[0] === "p") pid = value;
    else if (line[0] === "c") command = value;
    else if (line[0] === "n") {
      const port = Number(/^(?:127\.0\.0\.1|\*|\[::1\]|\[::\]|0\.0\.0\.0|localhost):(\d+)$/.exec(value)?.[1]);
      if (port >= 1024 && !NOT_WEB.has(port) && DEV_PROCESS.test(command) && !found.has(port)) {
        found.set(port, { pid, command, port });
      }
    }
  }
  return [...found.values()];
}

/** The folder each process runs in, the home folder aside: it names no project. */
async function workingFolders(pids: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (pids.length === 0) return result;
  try {
    const { stdout } = await run("/usr/sbin/lsof", ["-a", "-d", "cwd", "-p", pids.join(","), "-Fpn"], {
      timeout: 3000,
    });
    let pid = "";
    for (const line of stdout.split("\n")) {
      if (line[0] === "p") pid = line.slice(1);
      else if (line[0] === "n" && line.length > 2 && line.slice(1) !== homedir()) {
        result.set(pid, line.slice(1));
      }
    }
  } catch {
    // The port alone is still worth offering.
  }
  return result;
}

async function devServers(): Promise<ForkLocalServer[]> {
  try {
    const { stdout } = await run("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"], {
      timeout: 4000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const listening = parseLsof(stdout);
    const folders = await workingFolders([...new Set(listening.map((item) => item.pid))]);
    return listening.map(({ pid, command, port }) => {
      const cwd = folders.get(pid);
      return { name: (cwd && basename(cwd)) || command, url: `http://localhost:${port}`, port, source: "process", cwd };
    });
  } catch {
    return [];
  }
}

async function sandboxPreviews(): Promise<ForkLocalServer[]> {
  try {
    const { stdout } = await run("/opt/homebrew/bin/sbx", ["--no-input", "ls"], { timeout: 3000 });
    return stdout.split("\n").flatMap((line): ForkLocalServer[] => {
      const port = Number(/127\.0\.0\.1:(\d+)/.exec(line)?.[1]);
      if (!port) return [];
      const name = line.trim().split(/\s+/)[0] || `sandbox-${port}`;
      return [{ name, url: `http://127.0.0.1:${port}`, port, source: "sandbox" }];
    });
  } catch {
    return [];
  }
}

export async function listLocalServers(): Promise<ForkLocalServer[]> {
  const [sandboxes, servers] = await Promise.all([sandboxPreviews(), devServers()]);
  const taken = new Set(sandboxes.map((server) => server.port));
  return [
    ...sandboxes,
    ...servers.filter((server) => !taken.has(server.port)).sort((a, b) => a.port - b.port),
  ].slice(0, 24);
}
