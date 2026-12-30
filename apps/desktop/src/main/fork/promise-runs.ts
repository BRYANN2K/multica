// Tries the commands of the promises again when the branch they were merged
// into moves. It only reads code, never asks an agent anything, and leaves the
// computer to the agents while one works. A command is called broken after two
// failures, on code that passed before; then the merge it stopped with is
// looked for between the two.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PromiseCheck, PromiseCulprit, PromiseResult, PromiseRunState } from "@multica/core/projects/promises";
import { runGit } from "./git";
import { makeBox, runInBox, type Box, type Outcome } from "./promise-box";
import { checkOut, installerOf, plainText } from "./pull-runs";
import { fetchTrain, isIn } from "./train-git";

/** Commands tried at the same time. */
const AT_ONCE = 2;
const BUSY_MS = 60_000;
/** Folders of repositories nobody promises anything on any more are removed. */
const KEEP_MS = 7 * 24 * 60 * 60_000;

/** An agent started: what is left waits. */
class Paused extends Error {}
/** The code could not be made ready, which says nothing of the promise. */
class NotReady extends Error {}

export interface PromiseRunsOptions {
  /** Where the results are kept. */
  file: string;
  /** Where the code is put. */
  folder: string;
  rootOf: (repo: string) => Promise<string>;
  /** Whether an agent works on this computer. */
  isBusy: () => Promise<boolean>;
  onChange: (state: PromiseRunState) => void;
  busyMs?: number;
}

/** A place where one command runs at a time. */
interface Slot {
  folder: string;
  box: Box | null;
  /** The commit whose code and packages are there. */
  sha: string;
}

export class PromiseRuns {
  private readonly watched = new Map<string, { checks: PromiseCheck[]; everyMs: number }>();
  private results = new Map<string, PromiseResult>();
  private readonly running = new Set<string>();
  private errors: PromiseRunState["errors"] = [];
  private waiting = 0;
  private held = false;
  private again = false;
  private timer: NodeJS.Timeout | null = null;
  private working: Promise<void> | null = null;
  private loaded: Promise<void> | null = null;
  private saving = Promise.resolve();
  private readonly stopping = new AbortController();

  constructor(private readonly options: PromiseRunsOptions) {}

  private load(): Promise<void> {
    this.loaded ??= readFile(this.options.file, "utf-8").then(
      (text) => {
        const kept = JSON.parse(text) as PromiseResult[];
        if (Array.isArray(kept)) this.results = new Map(kept.map((result) => [result.key, result]));
      },
    ).catch(() => {});
    return this.loaded;
  }

  async state(): Promise<PromiseRunState> {
    await this.load();
    return this.now();
  }

  private now = (): PromiseRunState => ({
    results: [...this.results.values()],
    running: [...this.running],
    waiting: this.waiting,
    held: this.held,
    errors: this.errors,
  });

  private changed = () => this.options.onChange(this.now());

  async watch(workspace: string, checks: PromiseCheck[], everyMinutes: number): Promise<void> {
    const next = { checks, everyMs: everyMinutes * 60_000 };
    if (JSON.stringify(this.watched.get(workspace)) === JSON.stringify(next)) return;
    this.watched.set(workspace, next);
    await this.load();
    this.wake(0);
  }

  /** Try everything again on the code as it is now. */
  async run(): Promise<void> {
    await this.load();
    this.again = true;
    this.wake(0, true);
  }

  async rest(): Promise<void> {
    this.stopping.abort();
    if (this.timer) clearTimeout(this.timer);
    await this.working?.catch(() => {});
    await this.saving.catch(() => {});
  }

  private wake(ms: number, asked = false): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopping.signal.aborted) return;
    const every = [...this.watched.values()].flatMap(({ everyMs }) => (everyMs > 0 ? [everyMs] : []));
    if (every.length === 0 && !asked) return;
    this.timer = setTimeout(() => {
      this.working = (this.working ?? Promise.resolve()).then(() => this.look(asked)).catch(() => {});
      void this.working.then(() => this.wake(this.held ? (this.options.busyMs ?? BUSY_MS) : Math.min(...every, 60 * 60_000), this.held && asked));
    }, ms);
    this.timer.unref();
  }

  private async look(asked: boolean): Promise<void> {
    const checks = [...this.watched.values()].flatMap((one) => (one.everyMs > 0 || asked ? one.checks : []));
    const groups = Map.groupBy(checks, ({ repo, branch }) => JSON.stringify([repo, branch]));
    const all = this.again;
    this.errors = [];
    const work: { check: PromiseCheck; root: string; head: string }[] = [];
    for (const group of groups.values()) {
      const { repo, branch } = group[0]!;
      try {
        const root = await this.options.rootOf(repo);
        if (!root) throw new Error("no copy of it on this computer");
        const { base: head } = await fetchTrain(root, branch, []);
        for (const check of group) {
          const last = this.results.get(check.key);
          if (all || last?.sha !== head || last.command !== check.command) work.push({ check, root, head });
        }
      } catch (error) {
        this.errors.push({ repo, message: error instanceof Error ? error.message : String(error) });
      }
    }
    this.waiting = work.length;
    this.held = work.length > 0 && (await this.options.isBusy());
    this.changed();
    if (work.length === 0 || this.held) return;
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, work.length) }, (_, place) => this.take(work, place)));
    if (!this.held) this.again = false;
    this.changed();
    await this.tidy(new Set(checks.map(({ repo }) => folderName(repo))));
  }

  private async take(work: { check: PromiseCheck; root: string; head: string }[], place: number): Promise<void> {
    const slots = new Map<string, Slot>();
    while (work.length > 0 && !this.held && !this.stopping.signal.aborted) {
      const { check, root, head } = work.shift()!;
      const slot = slots.get(check.repo) ?? { folder: join(this.options.folder, folderName(check.repo), String(place)), box: null, sha: "" };
      slots.set(check.repo, slot);
      this.running.add(check.key);
      this.changed();
      try {
        const result = await this.judge(check, root, head, slot);
        if (this.stopping.signal.aborted) return;
        this.results.set(check.key, { key: check.key, command: check.command, sha: head, at: Date.now(), ...result });
        await this.save();
      } catch (error) {
        if (!(error instanceof Paused)) throw error;
        this.held = true;
        work.push({ check, root, head });
      } finally {
        this.running.delete(check.key);
        this.waiting = work.length + this.running.size;
        this.changed();
      }
    }
  }

  private async judge(
    check: PromiseCheck,
    root: string,
    head: string,
    slot: Slot,
  ): Promise<Pick<PromiseResult, "verdict" | "good" | "culprit" | "output">> {
    const known = this.results.get(check.key);
    const last = known?.command === check.command ? known : undefined;
    const good = last?.good ?? null;
    const attempt = (sha: string) => this.attempt(check, root, sha, slot);
    /** Null once it passed, else what the second failure said. */
    const failsTwice = async (sha: string): Promise<Outcome | null> => {
      if ((await attempt(sha)).ok) return null;
      const second = await attempt(sha);
      return second.ok ? null : second;
    };
    try {
      if ((await attempt(head)).ok) return { verdict: "held", good: head, culprit: null, output: "" };
      const second = await attempt(head);
      if (second.ok) return { verdict: "unstable", good: head, culprit: null, output: "" };
      const { output } = second;
      // Still broken by the same merge.
      if (last?.verdict === "broken" && last.culprit && (await isIn(root, last.culprit.sha, head))) {
        return { verdict: "broken", good, culprit: last.culprit, output };
      }
      let from = good;
      if (!from || !(await isIn(root, from, head))) {
        from = check.commit;
        if (!(await isIn(root, from, head)) || from === head || (await failsTwice(from))) return { verdict: "never", good, culprit: null, output };
      }
      const after = (await runGit(root, ["rev-list", "--first-parent", "--reverse", `${from}..${head}`])).split("\n").filter(Boolean);
      // The same code passed before: something else than a merge changed.
      if (after.length === 0) return { verdict: "broken", good: from, culprit: null, output };
      let pass = -1;
      let fail = after.length - 1;
      while (fail - pass > 1) {
        const middle = (pass + fail) >> 1;
        if (await failsTwice(after[middle]!)) fail = middle;
        else pass = middle;
      }
      return { verdict: "broken", good: pass === -1 ? from : after[pass]!, culprit: await this.culprit(root, after[fail]!), output };
    } catch (error) {
      if (!(error instanceof NotReady)) throw error;
      return { verdict: "unchecked", good, culprit: null, output: error.message };
    }
  }

  private async culprit(root: string, sha: string): Promise<PromiseCulprit> {
    return { sha, title: (await runGit(root, ["show", "--no-patch", "--format=%s", sha])).trim() };
  }

  private async attempt(check: PromiseCheck, root: string, sha: string, slot: Slot): Promise<Outcome> {
    if (await this.options.isBusy()) throw new Paused();
    const { signal } = this.stopping;
    const code = join(slot.folder, "code");
    if (slot.sha !== sha) {
      slot.sha = "";
      try {
        await checkOut(root, code, sha);
        await runGit(code, ["clean", "-ffdq"]);
      } catch (error) {
        throw new NotReady(error instanceof Error ? error.message : String(error));
      }
      await rm(join(slot.folder, "tmp"), { recursive: true, force: true });
      slot.box = await makeBox(slot.folder);
      if (existsSync(join(code, "package.json"))) {
        const install = installerOf(code);
        const { ok, output } = await runInBox(slot.box, install, signal);
        if (signal.aborted) throw new Paused();
        if (!ok) throw new NotReady(`${install.join(" ")}\n${plainText(output)}`);
      }
      slot.sha = sha;
      await utimes(slot.folder, new Date(), new Date());
    } else {
      // What the last command left would change what this one says.
      await runGit(code, ["checkout", "--quiet", "--force", sha]);
      await runGit(code, ["clean", "-ffdq"]);
    }
    const { ok, output } = await runInBox(slot.box!, ["/bin/sh", "-c", check.command], signal);
    if (signal.aborted) throw new Paused();
    return { ok, output: plainText(output) };
  }

  private async save(): Promise<void> {
    const text = JSON.stringify([...this.results.values()]);
    const { file } = this.options;
    this.saving = this.saving.catch(() => {}).then(async () => {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.new`, text, { mode: 0o600 });
      await rename(`${file}.new`, file);
    });
    await this.saving;
  }

  private async tidy(used: ReadonlySet<string>): Promise<void> {
    for (const name of await readdir(this.options.folder).catch(() => [] as string[])) {
      const path = join(this.options.folder, name);
      const age = Date.now() - ((await stat(path).catch(() => null))?.mtimeMs ?? Date.now());
      if (!used.has(name) && age > KEEP_MS) await rm(path, { recursive: true, force: true });
    }
  }
}

const folderName = (repo: string) => repo.replace(/[^\w.-]+/g, "-");
