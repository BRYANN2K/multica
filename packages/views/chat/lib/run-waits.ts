import type { RunViewSettings } from "@multica/core/chat/run-view-store";
import { stripShellWrapper } from "../../common/task-transcript/trace-event-presenter";

/**
 * Tells a command that only waits from one that works.
 *
 * It waits with a loop on `sleep`, a long `sleep`, or a command named in the
 * settings, and beside that it may only look at something: `sleep 60; pnpm
 * test` is work. Anything not recognised is work, so a wait can be missed but
 * a build is never called one.
 */

type WaitRules = Pick<RunViewSettings, "waitSeconds" | "waitCommands">;

/** Programs that look at something and change nothing. */
const LOOKS: ReadonlySet<string> = new Set([
  ":", "[", "[[", "awk", "break", "cat", "cd", "command", "continue", "cut", "date", "echo", "exit", "export",
  "false", "grep", "head", "jq", "ls", "lsof", "pgrep", "printf", "ps", "pwd", "rg", "seq", "sort", "tail", "test", "tr",
  "true", "uniq", "uptime", "wc",
]);
/** What `gh` and `git` may be asked beside a wait. */
const GH_LOOKS: ReadonlySet<string> = new Set(["view", "list", "checks", "status", "watch"]);
const GIT_LOOKS: ReadonlySet<string> = new Set(["diff", "grep", "log", "ls-remote", "rev-parse", "show", "status"]);
const KEYWORDS = /^(?:(?:(?:do|then|else|if|elif|while|until)\b|[!{(])\s*)+/;
const ASSIGNMENT = /^[A-Za-z_]\w*=/;

interface Parts {
  /** Simple commands, in order. */
  commands: string[];
  /** What `$( )` and backquotes run. */
  inner: string[];
}

/** Cuts a shell line into its commands, leaving quoted text whole. */
function split(source: string): Parts {
  const commands: string[] = [];
  const inner: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  const flush = () => {
    const command = current.trim();
    if (command) commands.push(command);
    current = "";
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (char === "\\" && quote !== "'") {
      current += source.slice(i, i + 2);
      i += 1;
      continue;
    }
    if (quote !== "'" && (char === "`" || (char === "$" && source[i + 1] === "("))) {
      const end = char === "`" ? source.indexOf("`", i + 1) : closing(source, i + 1);
      if (end < 0) return { commands: [source], inner };
      const body = source.slice(char === "`" ? i + 1 : i + 2, end);
      // `$(( ))` is arithmetic: it runs nothing.
      if (!body.startsWith("(")) inner.push(body);
      current += "$_";
      i = end;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    // `2>&1` and `&>` redirect; any other `&` separates.
    if (char === "&" && (source[i - 1] === ">" || source[i + 1] === ">")) {
      current += char;
      continue;
    }
    if (char === ";" || char === "\n" || char === "|" || char === "&") flush();
    else current += char;
  }
  flush();
  return { commands, inner };
}

/** The `)` that closes the `(` at `open`. */
function closing(source: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i]!;
    if (char === "\\") i += 1;
    else if (quote) quote = char === quote ? null : quote;
    else if (char === "'" || char === '"') quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")" && (depth -= 1) === 0) return i;
  }
  return -1;
}

const UNIT = { s: 1, m: 60, h: 3600, d: 86_400 } as const;

function sleepSeconds(command: string): number | null {
  const match = /^sleep\s+(\d*\.?\d+)([smhd])?\b/.exec(command);
  return match ? Number(match[1]) * UNIT[(match[2] ?? "s") as keyof typeof UNIT] : null;
}

/** `"$MULTICA_GH_PATH" run view` and `/opt/homebrew/bin/gh run view` are `gh run view`. */
function words(command: string): string[] {
  const [first = "", ...rest] = command.split(/\s+/);
  const program = first.replace(/["']/g, "").replace(/^.*\//, "");
  return [/GH_PATH\}?$/i.test(program) ? "gh" : program, ...rest];
}

function hasInOrder(text: readonly string[], wanted: string): boolean {
  const parts = wanted.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || text[0] !== parts[0]) return false;
  let at = 0;
  for (const word of text) if (word === parts[at]) at += 1;
  return at === parts.length;
}

function onlyLooks(text: readonly string[]): boolean {
  const [program = "", ...args] = text;
  if (program === "gh") return args.slice(0, 2).some((arg) => GH_LOOKS.has(arg));
  if (program === "git") return GIT_LOOKS.has(args[args[0] === "-C" ? 2 : 0] ?? "");
  if (program === "sed") return !args.some((arg) => /^-\w*i|^--in-place/.test(arg));
  if (program === "xargs") return onlyLooks(words(args.filter((arg) => !arg.startsWith("-")).join(" ")));
  return LOOKS.has(program);
}

export function isWaitCommand(raw: string, rules: WaitRules): boolean {
  const source = stripShellWrapper(raw.trim());
  // A script written in the command could do anything.
  if (!source || source.includes("<<")) return false;
  let sleeps = 0;
  let waits = false;
  let loop: { polls: boolean; sleeps: boolean } | null = null;

  const read = (text: string): boolean => {
    const { commands, inner } = split(text);
    for (const command of commands) {
      if (/^(?:while|until)\b/.test(command)) loop = { polls: true, sleeps: false };
      // Counting to a number is a wait only when it can stop before the end.
      else if (/^for\b/.test(command)) {
        loop = { polls: false, sleeps: false };
        continue;
      }
      const bare = command.replace(KEYWORDS, "").replace(/^timeout\s+\S+\s+/, "").replace(/[)}]+$/, "").trim();
      if (bare === "break" && loop) loop.polls = true;
      if (/^done\b/.test(bare)) {
        if (loop?.polls && loop.sleeps) waits = true;
        loop = null;
        continue;
      }
      if (bare === "" || bare === "fi" || ASSIGNMENT.test(bare)) continue;
      const seconds = sleepSeconds(bare);
      if (seconds !== null) {
        if (loop) loop.sleeps = true;
        else sleeps += seconds;
        continue;
      }
      const text = words(bare);
      if (rules.waitCommands.some((wanted) => hasInOrder(text, wanted))) waits = true;
      else if (!onlyLooks(text)) return false;
    }
    return inner.every(read);
  };

  return read(source) && (waits || sleeps >= rules.waitSeconds);
}
