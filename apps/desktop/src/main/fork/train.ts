// The merge train. It builds each branch on the target and on the branches
// before it, sends them together so the checks run at the same time, then
// merges them in order, each on the exact commit that was checked. It never
// forces a push and never edits code: a file no rule joins puts its pull
// request out. Every step reads GitHub again first, so the train goes on from
// wherever the app was closed.
//
// A target that keeps no merge commit takes squashes. GitHub writes a commit
// nobody could check before, so there the train goes one by one: each branch is
// built and checked once the one before is in.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parse } from "smol-toml";
import {
  TRAIN_FILE,
  isTrainLive,
  type TrainPlan,
  type TrainPlanCar,
  type TrainReason,
  type TrainRefusal,
  type TrainRequest,
  type TrainRun,
  type TrainRunCar,
} from "@multica/core/projects/train";
import { gitLine, runGit } from "./git";
import { mapLimit } from "./sources";
import { fetchTrain, isHere, isIn, mergeInto, pushAll, readFileAt, squashOnto } from "./train-git";
import { HubRefusal, type HubPull, type TrainHub } from "./train-github";

const POLL_MS = 20_000;
/** GitHub needs a moment after each merge before it takes the next one. */
const MAX_REFUSALS = 5;
const MAX_KEPT = 20;

interface Car extends TrainRunCar {
  /** Every commit its branch may be at without anyone else having pushed. */
  known: string[];
  /** Whether `built` is what its branch holds on GitHub. */
  sent: boolean;
  refusals: number;
}

interface Run extends Omit<TrainRun, "cars"> {
  cars: Car[];
  root: string;
  joinable: string[];
  /** Where the target is, as far as the train knows. */
  base: string;
}

export interface TrainFile {
  target: string;
  join: string[];
  closed: string[];
  checks: string[];
}

export function readTrainFile(text: string): TrainFile {
  const found = parse(text);
  const names = (key: string): string[] => {
    const value = found[key] ?? [];
    if (!Array.isArray(value) || !value.every((name) => typeof name === "string")) throw new Error(`"${key}" is a list of names`);
    return value as string[];
  };
  const target = found.target ?? "";
  if (typeof target !== "string") throw new Error('"target" is the name of a branch');
  return { target, join: names("join"), closed: names("closed"), checks: names("checks") };
}

interface Built {
  number: number;
  commit: string;
  /** The target with it in. */
  after: string;
  joined: string[];
}
/** Those built and checked at the same time: all of them, or one when each is squashed. */
const upNext = (run: Run): Car[] => run.cars.filter(stillIn).slice(0, run.squash ? 1 : undefined);
type Heads = ReadonlyMap<number, string | null>;
type Stuck = { number: number; files: string[]; with: number | null };

const stillIn = ({ state }: Pick<TrainRunCar, "state">) => state === "waiting" || state === "checking";

/** Each branch on the target and on those before it. One that stops is left out, and the next ones go on without it. */
async function buildChain(
  root: string,
  target: string,
  base: string,
  cars: { number: number; from: string; branch: string }[],
  joinable: readonly string[],
  squash: boolean,
): Promise<{ built: Built[]; stuck: Stuck[] }> {
  const built: Built[] = [];
  const stuck: Stuck[] = [];
  for (const { number, from, branch } of cars) {
    const last = built.at(-1);
    const merge = await mergeInto(root, from, last?.after ?? base, joinable, `Merge ${target} into ${branch}`);
    if (merge.ok) {
      const after = squash ? await squashOnto(root, merge.commit, last?.after ?? base) : merge.commit;
      built.push({ number, commit: merge.commit, after, joined: merge.joined });
      continue;
    }
    // The first one it stops against, so both can be named.
    let against: number | null = null;
    const alone = await mergeInto(root, from, base, joinable, "try");
    if (alone.ok) {
      for (const before of built) {
        if ((await mergeInto(root, from, before.after, joinable, "try")).ok) continue;
        against = before.number;
        break;
      }
    }
    stuck.push({ number, files: merge.files, with: against });
  }
  return { built, stuck };
}

const refusedFor = ({ repo, projectId }: TrainRequest, refusal: TrainRefusal, target = ""): TrainPlan => ({
  repo,
  projectId,
  target,
  targetSha: "",
  squash: false,
  checks: [],
  cars: [],
  refusal,
});

function pullReason(pull: HubPull | undefined, repo: string, target: string): TrainReason | null {
  if (!pull || pull.state !== "open") return { kind: "closed" };
  if (pull.draft) return { kind: "draft" };
  if (pull.base !== target) return { kind: "other_target", branch: pull.base };
  if (pull.headRepo?.toLowerCase() !== repo.toLowerCase()) return { kind: "other_repository" };
  return pull.reviewNeeded ? { kind: "review_needed" } : null;
}

export interface TrainsOptions {
  /** Where the trains are kept. */
  file: string;
  /** Null when nobody is signed in to GitHub. */
  hub: () => Promise<TrainHub | null>;
  /** The copy of a repository on this machine, or an empty string. */
  rootOf: (repo: string) => Promise<string>;
  onChange: (runs: TrainRun[]) => void;
  pollMs?: number;
}

export class Trains {
  private runs: Run[] = [];
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly working = new Map<string, Promise<void>>();
  private saving = Promise.resolve();
  private loaded: Promise<void> | null = null;

  constructor(private readonly options: TrainsOptions) {}

  /** Read the trains kept, and go on with those under way. */
  resume(): Promise<void> {
    this.loaded ??= this.load();
    return this.loaded;
  }

  private async load(): Promise<void> {
    try {
      const kept = JSON.parse(await readFile(this.options.file, "utf-8")) as Run[];
      if (Array.isArray(kept)) this.runs = kept;
    } catch {
      return;
    }
    for (const run of this.runs) if (isTrainLive(run)) this.next(run, 0);
  }

  async list(): Promise<TrainRun[]> {
    await this.resume();
    return this.shown();
  }

  private shown(): TrainRun[] {
    return this.runs.map(({ root: _root, joinable: _joinable, base: _base, cars, ...run }) => ({
      ...run,
      cars: cars.map(({ known: _known, sent: _sent, refusals: _refusals, ...car }) => car),
    }));
  }

  private async save(): Promise<void> {
    const text = JSON.stringify(this.runs);
    this.saving = this.saving.catch(() => {}).then(async () => {
      const { file } = this.options;
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.new`, text, { mode: 0o600 });
      await rename(`${file}.new`, file);
    });
    await this.saving;
    this.options.onChange(this.shown());
  }

  async plan(request: TrainRequest): Promise<TrainPlan> {
    const { repo, projectId, cars: asked } = request;
    const refused = (refusal: TrainRefusal, target?: string) => refusedFor(request, refusal, target);
    await this.resume();
    const root = await this.options.rootOf(repo);
    if (!root) return refused({ kind: "no_copy" });
    const hub = await this.options.hub();
    if (!hub) return refused({ kind: "not_signed_in" });
    const [about, pulls] = await Promise.all([hub.repository(repo), hub.pulls(repo, asked.map(({ number }) => number))]);
    if (!about.canPush) return refused({ kind: "no_push" });

    // The file is read on the branch most of them go to, never in a pull request.
    const goesTo = asked.flatMap(({ number }) => pulls.get(number)?.base ?? []);
    const branch = [...new Set(goesTo)].sort((a, b) => goesTo.filter((to) => to === b).length - goesTo.filter((to) => to === a).length)[0];
    if (!branch) return refused({ kind: "no_target" });
    const text = await readFileAt(root, (await fetchTrain(root, branch, [])).base, TRAIN_FILE);
    if (text === null) return refused({ kind: "no_file", branch });
    let file: TrainFile;
    try {
      file = readTrainFile(text);
    } catch (error) {
      return refused({ kind: "bad_file", message: error instanceof Error ? error.message : String(error) });
    }
    const { target } = file;
    if (!target) return refused({ kind: "no_target" });
    if (target === about.defaultBranch) return refused({ kind: "default_branch", branch: target }, target);
    if (file.closed.includes(target)) return refused({ kind: "closed_branch", branch: target }, target);
    const squash = !about.mergeCommits || (await hub.isLinear(repo, target));
    if (squash && !about.squash) return refused({ kind: "no_method", branch: target }, target);
    const checks = [...new Set([...(await hub.requiredChecks(repo, target)), ...file.checks])];
    if (checks.length === 0) return refused({ kind: "no_checks", branch: target }, target);

    const cars = asked.map(({ number, issueId }): TrainPlanCar => {
      const pull = pulls.get(number);
      return {
        number,
        issueId,
        title: pull?.title ?? "",
        url: pull?.url ?? "",
        branch: pull?.branch ?? "",
        head: pull?.head ?? "",
        reason: pullReason(pull, repo, target),
        joined: [],
      };
    });
    const { base, heads } = await fetchTrain(root, target, cars.filter(({ reason }) => !reason));
    for (const car of cars) if (!car.reason) car.head = heads.get(car.number) ?? car.head;
    await this.markHeld(root, base, repo, cars, hub);
    const { built, stuck } = await buildChain(
      root,
      target,
      base,
      cars.filter(({ reason }) => !reason).map(({ number, head, branch }) => ({ number, from: head, branch })),
      file.join,
      squash,
    );
    for (const car of cars) {
      const stop = stuck.find(({ number }) => number === car.number);
      if (stop) car.reason = { kind: "conflict", files: stop.files, with: stop.with };
      car.joined = built.find(({ number }) => number === car.number)?.joined ?? [];
    }
    return { repo, projectId, target, targetSha: base, squash, checks, cars, refusal: null };
  }

  /** Put out a branch that would bring in the commits of a pull request nobody merged. */
  private async markHeld(root: string, base: string, repo: string, cars: TrainPlanCar[], hub: TrainHub): Promise<void> {
    const left = this.runs.filter((run) => run.repo === repo).flatMap((run) => run.cars.filter(({ state }) => state === "out"));
    // One that was squashed since is in, though its commits are not.
    const since = left.length > 0 ? await hub.pulls(repo, [...new Set(left.map(({ number }) => number))]) : new Map<number, HubPull>();
    const others = [
      ...cars.map(({ number, head }) => ({ number, commit: head })),
      // Commits an earlier train made of a pull request that then left it.
      ...left
        .filter(({ number }) => since.get(number)?.state !== "merged")
        .flatMap(({ number, known }) => known.map((commit) => ({ number, commit }))),
    ].filter(({ commit }) => commit !== "");
    const open: typeof others = [];
    for (const other of others) if (!(await isIn(root, other.commit, base))) open.push(other);
    const ahead = new Map<number, string>();
    for (const car of cars) {
      if (car.reason) continue;
      for (const { number, commit } of open) {
        if (number === car.number || !(await isIn(root, commit, car.head))) continue;
        // The one before brings these commits in itself.
        const before = ahead.get(number);
        if (before && (await isIn(root, commit, before))) continue;
        car.reason = { kind: "holds", number };
        break;
      }
      if (!car.reason) ahead.set(car.number, car.head);
    }
  }

  async start(seen: TrainPlan): Promise<TrainRun> {
    const now = await this.plan(seen);
    if (now.refusal) throw new Error(now.refusal.kind);
    if (JSON.stringify(now) !== JSON.stringify(seen)) throw new Error("changed");
    if (this.runs.some((run) => run.repo === now.repo && run.target === now.target && isTrainLive(run))) throw new Error("busy");
    if (now.cars.every(({ reason }) => reason)) throw new Error("empty");
    const root = await this.options.rootOf(now.repo);
    const text = await readFileAt(root, now.targetSha, TRAIN_FILE);
    const run: Run = {
      id: randomUUID(),
      repo: now.repo,
      projectId: now.projectId,
      target: now.target,
      squash: now.squash,
      checks: now.checks,
      phase: "building",
      startedAt: Date.now(),
      endedAt: null,
      rounds: 0,
      error: "",
      root,
      joinable: readTrainFile(text ?? "").join,
      base: now.targetSha,
      cars: now.cars.map((car) => ({
        ...car,
        state: car.reason ? "out" : "waiting",
        built: null,
        checksDone: 0,
        known: [car.head],
        sent: false,
        refusals: 0,
      })),
    };
    this.runs = [run, ...this.runs.filter((one, i) => isTrainLive(one) || i < MAX_KEPT - 1)];
    await this.save();
    this.next(run, 0);
    return this.shown()[0]!;
  }

  async stop(id: string): Promise<void> {
    const run = this.runs.find((one) => one.id === id);
    if (!run || !isTrainLive(run)) return;
    run.phase = "stopping";
    await this.save();
    this.next(run, 0);
  }

  /** Stop looking, for a test or when the app quits. The trains go on next time. */
  async rest(): Promise<void> {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    await Promise.all(this.working.values());
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private next(run: Run, wait: number): void {
    clearTimeout(this.timers.get(run.id));
    const timer = setTimeout(() => {
      this.timers.delete(run.id);
      const before = this.working.get(run.id) ?? Promise.resolve();
      const work = before.then(() => this.work(run));
      this.working.set(run.id, work);
    }, wait);
    timer.unref();
    this.timers.set(run.id, timer);
  }

  private async work(run: Run): Promise<void> {
    if (!isTrainLive(run)) return;
    let again = false;
    try {
      again = await this.advance(run);
      run.error = "";
    } catch (error) {
      run.error = error instanceof Error ? error.message : String(error);
    }
    await this.save().catch(() => {});
    if (isTrainLive(run)) this.next(run, again ? 0 : (this.options.pollMs ?? POLL_MS));
  }

  /** One look and at most one merge. True when there is more to do at once. */
  private async advance(run: Run): Promise<boolean> {
    if (this.stopHere(run)) return false;
    const hub = await this.options.hub();
    if (!hub) throw new Error("Sign in to GitHub first");
    const live = () => run.cars.filter(stillIn);

    const pulls = await hub.pulls(run.repo, live().map(({ number }) => number));
    const { base, heads } = await fetchTrain(run.root, run.target, live());
    for (const car of live()) {
      // It may have left with one before it.
      if (!stillIn(car)) continue;
      const pull = pulls.get(car.number);
      if (pull?.state === "merged") car.state = "merged";
      else {
        const reason = pullReason(pull, run.repo, run.target);
        if (reason) await this.putOut(run, car, reason, heads);
        else if (!car.known.includes(heads.get(car.number) ?? "")) await this.putOut(run, car, { kind: "pushed" }, heads);
      }
    }
    if (live().length === 0) return this.end(run);

    const place = await this.placeOf(run, base);
    // GitHub shows the last merge a moment later: wait for it.
    if (place === "late") return false;
    if (place === "moved" || upNext(run).some(({ sent }) => !sent)) return this.build(run, base, heads);
    run.base = base;
    return this.merge(run, hub, upNext(run), heads);
  }

  private stopHere(run: Run): boolean {
    if (run.phase !== "stopping") return false;
    run.phase = "stopped";
    run.endedAt = Date.now();
    return true;
  }

  private end(run: Run): false {
    run.phase = "done";
    run.endedAt = Date.now();
    return false;
  }

  /** Whether the target only moved by the merges of this train. */
  private async placeOf(run: Run, base: string): Promise<"ours" | "late" | "moved"> {
    if (base === run.base) return "ours";
    if (run.squash) return (await isHere(run.root, run.base)) && !(await isIn(run.root, base, run.base)) ? "moved" : "late";
    if (await isIn(run.root, base, run.base)) return "late";
    if (!(await isIn(run.root, run.base, base))) return "moved";
    const merges = (await runGit(run.root, ["rev-list", "--first-parent", `${run.base}..${base}`])).split("\n").filter(Boolean);
    const ours = new Set(run.cars.flatMap(({ known }) => known));
    for (const merge of merges) {
      const second = await gitLine(run.root, ["rev-parse", "--verify", "--quiet", `${merge}^2`]);
      if (!second || !ours.has(second)) return "moved";
    }
    return "ours";
  }

  /** Take one out, with those whose branch already holds its commits. True when others left with it. */
  private async putOut(run: Run, car: Car, reason: TrainReason, heads: Heads): Promise<boolean> {
    car.state = "out";
    car.reason = reason;
    // Taking its commits out of the others would need force, and merging them
    // would bring it in.
    const holds = await mapLimit(run.cars.filter(stillIn), async (other) => {
      for (const commit of car.known) if (await isIn(run.root, commit, heads.get(other.number) ?? other.head)) return [other];
      return [];
    });
    for (const other of holds.flat()) Object.assign(other, { state: "out", reason: { kind: "behind", number: car.number } });
    return holds.flat().length > 0;
  }

  private async build(run: Run, base: string, heads: Heads): Promise<boolean> {
    const live = () => run.cars.filter(stillIn);
    if (run.phase === "running") run.phase = "building";
    let chain;
    for (;;) {
      const cars = upNext(run).map(({ number, branch }) => ({ number, branch, from: heads.get(number)! }));
      chain = await buildChain(run.root, run.target, base, cars, run.joinable, run.squash);
      let others = false;
      for (const { number, files, with: against } of chain.stuck) {
        const car = run.cars.find((one) => one.number === number)!;
        if (car.state === "out") continue;
        others = (await this.putOut(run, car, { kind: "conflict", files, with: against }, heads)) || others;
      }
      // Others left with it: those behind are built again without them.
      if (!others && (chain.built.length > 0 || live().length === 0)) break;
    }
    run.base = base;
    if (live().length === 0) return this.end(run);

    const pushes: { branch: string; commit: string }[] = [];
    for (const { number, commit, joined } of chain.built) {
      const car = run.cars.find((one) => one.number === number)!;
      if (!car.known.includes(commit)) car.known.push(commit);
      car.built = commit;
      car.joined = [...new Set([...car.joined, ...joined])];
      car.checksDone = 0;
      car.sent = false;
      if (heads.get(number) !== commit) pushes.push({ branch: car.branch, commit });
    }
    // Written down first: closed right after the push, the app knows these commits are its own.
    await this.save();
    if (this.stopHere(run)) return false;
    if (pushes.length > 0) {
      const sent = await pushAll(run.root, pushes);
      if (!sent.ok) {
        const now = await fetchTrain(run.root, run.target, live());
        // Someone pushed meanwhile: the next look puts that one out.
        if (live().some(({ number, known }) => !known.includes(now.heads.get(number) ?? ""))) return true;
        throw new Error(sent.message);
      }
      run.rounds += 1;
    }
    for (const car of upNext(run)) Object.assign(car, { state: "checking", sent: true });
    if (run.phase === "building") run.phase = "running";
    return true;
  }

  private async merge(run: Run, hub: TrainHub, live: Car[], heads: Heads): Promise<boolean> {
    const read = await mapLimit(live, ({ built }) => hub.checks(run.repo, built!));
    for (const [i, car] of live.entries()) {
      const states = run.checks.map((name) => read[i]!.filter((check) => check.name === name).map(({ state }) => state));
      car.checksDone = states.filter((found) => found.length > 0 && found.every((state) => state === "passed")).length;
      const failed = run.checks.filter((_, at) => states[at]!.includes("failed"));
      if (failed.length > 0 && car.state !== "out") await this.putOut(run, car, { kind: "checks_failed", checks: failed }, heads);
    }
    const [first] = live.filter(({ state }) => state === "checking");
    if (!first) return run.cars.some(stillIn) || this.end(run);
    if (first.checksDone < run.checks.length) return false;
    if (this.stopHere(run)) return false;
    try {
      run.base = await hub.merge(run.repo, first.number, first.built!, run.squash);
      first.state = "merged";
      return true;
    } catch (error) {
      if (!(error instanceof HubRefusal)) throw error;
      first.refusals += 1;
      if (first.refusals < MAX_REFUSALS) throw error;
      await this.putOut(run, first, { kind: "refused", message: error.message }, heads);
      return true;
    }
  }
}
