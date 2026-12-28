// Where a terminal can open: this Mac, the hosts in ~/.ssh/config, the pods
// the user's kubeconfigs reach, and saved commands.
//
// A target's id says everything needed to open it, so opening one never waits
// for discovery: listing pods can take seconds when a cluster is unreachable.

import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ForkTerminalTarget } from "../../shared/fork-workbench";

const run = promisify(execFile);
const CUSTOM_PATH = join(homedir(), ".multica", "terminal-targets.json");
const KUBE_DIR = join(homedir(), ".kube");
const SYSTEM_NAMESPACES = new Set(["kube-system", "kube-public", "kube-node-lease", "cert-manager"]);
const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const TERMINAL_PATH = [
  join(homedir(), ".local", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
].join(":");

export function loginShell(): string {
  return process.env.SHELL || "/bin/zsh";
}

interface SavedTarget {
  id: string;
  label: string;
  detail: string;
  /** The command as typed. Older entries carry it split instead. */
  commandLine?: string;
  command?: string;
  args?: string[];
}

export interface TerminalCommand {
  label: string;
  file: string;
  args: string[];
}

async function readSaved(): Promise<SavedTarget[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(CUSTOM_PATH, "utf-8"));
    return Array.isArray(parsed) ? (parsed as SavedTarget[]).filter((item) => item?.id && item.label) : [];
  } catch {
    return [];
  }
}

async function writeSaved(targets: SavedTarget[]): Promise<void> {
  await mkdir(join(homedir(), ".multica"), { recursive: true });
  await writeFile(CUSTOM_PATH, `${JSON.stringify(targets, null, 2)}\n`, "utf-8");
}

export async function addCustomTarget(label: string, commandLine: string): Promise<ForkTerminalTarget> {
  const saved: SavedTarget = {
    id: `custom:${Date.now().toString(36)}`,
    label: label.trim(),
    detail: commandLine.trim(),
    commandLine: commandLine.trim(),
  };
  if (!saved.label || !saved.commandLine) throw new Error("A name and a command are required");
  await writeSaved([...(await readSaved()), saved]);
  return { id: saved.id, label: saved.label, kind: "custom", detail: saved.detail };
}

export async function removeCustomTarget(id: string): Promise<void> {
  await writeSaved((await readSaved()).filter((target) => target.id !== id));
}

/** Host aliases a person would connect to: no patterns, no git forges. */
export function parseSshHosts(config: string): string[] {
  const hosts = new Set<string>();
  for (const line of config.split("\n")) {
    const names = /^\s*Host\s+(.+)$/i.exec(line)?.[1];
    for (const name of names?.trim().split(/\s+/) ?? []) {
      if (SAFE_NAME_RE.test(name) && !/^(github|gitlab|bitbucket)\./.test(name)) hosts.add(name);
    }
  }
  return [...hosts];
}

/** Everything known without asking a cluster. */
export async function listInstantTargets(): Promise<ForkTerminalTarget[]> {
  const [saved, sshConfig] = await Promise.all([
    readSaved(),
    readFile(join(homedir(), ".ssh", "config"), "utf-8").catch(() => ""),
  ]);
  return [
    { id: "local", label: "Home folder", kind: "local", detail: loginShell() },
    ...saved.map(
      (target): ForkTerminalTarget => ({
        id: target.id,
        label: target.label,
        kind: "custom",
        detail: target.detail,
      }),
    ),
    ...parseSshHosts(sshConfig).map(
      (host): ForkTerminalTarget => ({ id: `ssh:${host}`, label: host, kind: "ssh", detail: `ssh ${host}` }),
    ),
  ];
}

async function kubeconfigs(): Promise<string[]> {
  const files = await readdir(KUBE_DIR).catch(() => [] as string[]);
  return files.filter((file) => file === "config" || /\.ya?ml$/.test(file));
}

const clusterName = (file: string) => file.replace(/\.ya?ml$/, "");

export async function listPods(): Promise<ForkTerminalTarget[]> {
  const perCluster = await Promise.all(
    (await kubeconfigs()).map(async (file): Promise<ForkTerminalTarget[]> => {
      try {
        const { stdout } = await run(
          "kubectl",
          [
            "--kubeconfig",
            join(KUBE_DIR, file),
            "--request-timeout=5s",
            "get",
            "pods",
            "-A",
            "--field-selector=status.phase=Running",
            "-o",
            'jsonpath={range .items[*]}{.metadata.namespace}/{.metadata.name}{"\\n"}{end}',
          ],
          { timeout: 8000, env: { ...process.env, PATH: TERMINAL_PATH } },
        );
        const cluster = clusterName(file);
        return stdout
          .split("\n")
          .map((row) => row.trim().split("/"))
          .filter(([namespace, pod]) => namespace && pod && !SYSTEM_NAMESPACES.has(namespace))
          .map(([namespace, pod]) => ({
            id: `k8s:${cluster}:${namespace}:${pod}`,
            label: pod!,
            kind: "k8s",
            detail: `${cluster} · ${namespace}`,
          }));
      } catch {
        return [];
      }
    }),
  );
  return perCluster.flat().sort((a, b) => a.detail.localeCompare(b.detail) || a.label.localeCompare(b.label));
}

/** Turn a target id into the command that opens it. */
export async function resolveTarget(id: string): Promise<TerminalCommand | null> {
  if (id === "local") return { label: "This Mac", file: loginShell(), args: ["-l"] };
  if (id.startsWith("ssh:")) {
    const host = id.slice(4);
    // The host becomes an argument of ssh: it must never read as an option.
    return SAFE_NAME_RE.test(host) ? { label: host, file: "ssh", args: [host] } : null;
  }
  if (id.startsWith("k8s:")) {
    const [, cluster = "", namespace = "", pod = ""] = id.split(":");
    const file = (await kubeconfigs()).find((name) => clusterName(name) === cluster);
    if (!file || !SAFE_NAME_RE.test(namespace) || !SAFE_NAME_RE.test(pod)) return null;
    return {
      label: `${namespace}/${pod}`,
      file: "kubectl",
      args: [
        "--kubeconfig",
        join(KUBE_DIR, file),
        "-n",
        namespace,
        "exec",
        "-it",
        pod,
        "--",
        "sh",
        "-c",
        "command -v bash >/dev/null 2>&1 && exec bash -l || exec sh",
      ],
    };
  }
  const saved = (await readSaved()).find((target) => target.id === id);
  if (!saved) return null;
  if (saved.commandLine) {
    // Through the login shell, so quotes, variables and aliases work as typed.
    return { label: saved.label, file: loginShell(), args: ["-lic", saved.commandLine] };
  }
  return saved.command ? { label: saved.label, file: saved.command, args: saved.args ?? [] } : null;
}
