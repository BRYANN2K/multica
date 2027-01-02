// @vitest-environment node
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isTrainLive, type TrainPlan, type TrainRun } from "@multica/core/projects/train";
import { readTrainFile, Trains } from "./train";
import { joinText } from "./train-git";
import { HubRefusal, latestChecks, type HubCheck, type HubPull, type TrainHub } from "./train-github";

// Each test runs some hundred real git processes: on a busy machine they pass the usual five seconds.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const REPO = "acme/shop";
const FILE = 'target = "next"\njoin = ["NEWS.md"]\nclosed = ["live"]\n';

let folder = "";
let origin = "";
let copy = "";
let work = "";
const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const at = (ref: string) => run(origin, "rev-parse", ref);

/** GitHub, over the local repository. Checks and answers are what each test says. */
class FakeHub implements TrainHub {
  pullsBy = new Map<number, HubPull & { sentTo: string[] }>();
  /** What a check says of a commit. Every commit is green unless told. */
  verdict: (sha: string, name: string) => HubCheck["state"] | null = () => "passed";
  beforeMerge: (number: number) => void = () => {};
  refuse: string | null = null;
  merges: number[] = [];
  about = { defaultBranch: "main", canPush: true, mergeCommits: true, squash: true };
  linear = false;
  required = ["test"];

  repository = async () => this.about;
  requiredChecks = async () => this.required;
  isLinear = async () => this.linear;
  pulls = async (_repo: string, numbers: number[]) => {
    const found = new Map<number, HubPull>();
    for (const number of numbers) {
      const pull = this.pullsBy.get(number);
      if (pull) found.set(number, { ...pull, head: pull.state === "open" ? at(`refs/heads/${pull.branch}`) : pull.head });
    }
    return found;
  };
  checks = async (_repo: string, sha: string) =>
    this.required.flatMap((name): HubCheck[] => {
      const state = this.verdict(sha, name);
      return state ? [{ name, state }] : [];
    });
  merge = async (_repo: string, number: number, sha: string, squash: boolean) => {
    this.beforeMerge(number);
    if (this.refuse) throw new HubRefusal(this.refuse);
    if (this.linear && !squash) throw new HubRefusal("This branch must not contain merge commits");
    const pull = this.pullsBy.get(number)!;
    if (pull.state !== "open") throw new HubRefusal("Pull Request is not mergeable");
    if (at(`refs/heads/${pull.branch}`) !== sha) throw new HubRefusal("Head branch was modified. Review and try the merge again.");
    run(work, "fetch", "-q", "origin");
    run(work, "checkout", "-q", "--detach", "origin/next");
    if (squash) {
      run(work, "merge", "-q", "--squash", sha);
      run(work, "commit", "-qm", `Change ${number} (#${number})`);
    } else run(work, "merge", "-q", "--no-ff", "-m", `Merge #${number}`, sha);
    run(work, "push", "-q", "origin", "HEAD:refs/heads/next");
    pull.state = "merged";
    pull.head = sha;
    this.merges.push(number);
    return at("refs/heads/next");
  };
}

let hub: FakeHub;
let trains: Trains;
const open = () =>
  new Trains({ file: join(folder, "trains.json"), hub: async () => hub, rootOf: async () => copy, onChange: () => {}, pollMs: 5 });

const write = (path: string, content: string) => writeFileSync(join(work, path), content);
const LINES = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
const page = (line: number, text: string) => `${LINES.map((old, i) => (i + 1 === line ? text : old)).join("\n")}\n`;
const news = (...entries: string[]) => `# News\n\n## Next\n\n${entries.map((entry) => `- ${entry}\n`).join("")}\n## 1.0\n\n- first\n`;

/** Push a change to a branch, made from where it is or from the target. */
function change(branch: string, files: Record<string, string>, from = "origin/next") {
  run(work, "fetch", "-q", "origin");
  run(work, "checkout", "-q", "--detach", from);
  for (const [path, content] of Object.entries(files)) write(path, content);
  run(work, "add", "-A");
  run(work, "commit", "-qm", `change ${branch}`);
  run(work, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
}
function pull(number: number, files: Record<string, string>, patch: Partial<HubPull> = {}, from?: string) {
  const branch = `b${number}`;
  change(branch, files, from);
  hub.pullsBy.set(number, {
    number,
    title: `Change ${number}`,
    url: `https://example.com/${number}`,
    state: "open",
    draft: false,
    head: at(`refs/heads/${branch}`),
    branch,
    headRepo: REPO,
    base: "next",
    reviewNeeded: false,
    mergeCommit: null,
    sentTo: [],
    ...patch,
  });
}
const plan = (...numbers: number[]) => trains.plan({ repo: REPO, projectId: null, cars: numbers.map((number) => ({ number, issueId: `card-${number}` })) });
const start = async (...numbers: number[]) => trains.start(await plan(...numbers));
const now = async () => (await trains.list())[0]!;
async function until(done: (train: TrainRun) => boolean): Promise<TrainRun> {
  for (let i = 0; i < 1500; i++) {
    const train = await now();
    if (done(train)) return train;
    await new Promise((next) => setTimeout(next, 5));
  }
  throw new Error(`Still ${JSON.stringify(await now(), null, 1)}`);
}
const ended = () => until((train) => !isTrainLive(train));
const states = (train: TrainRun) => train.cars.map(({ state }) => state);
const targetFile = (path: string) => run(origin, "show", `next:${path}`);

let model = "";
beforeAll(() => {
  model = realpathSync(mkdtempSync(join(tmpdir(), "train-model-")));
  const [first, there, here] = ["work", "origin.git", "copy.git"].map((name) => join(model, name)) as [string, string, string];
  mkdirSync(join(first, ".multica"), { recursive: true });
  run(model, "init", "-q", "--bare", "-b", "main", there);
  run(first, "init", "-q", "-b", "main");
  run(first, "config", "user.email", "t@example.com");
  run(first, "config", "user.name", "T");
  // A relative address, so the three can be copied together.
  run(first, "remote", "add", "origin", "../origin.git");
  work = first;
  write("page.txt", page(0, ""));
  write("NEWS.md", news());
  write(".multica/train.toml", FILE);
  run(first, "add", "-A");
  run(first, "commit", "-qm", "first");
  run(first, "push", "-q", "origin", "HEAD:main", "HEAD:next", "HEAD:live");
  run(model, "clone", "-q", "--bare", there, here);
  run(here, "config", "user.email", "t@example.com");
  run(here, "config", "user.name", "T");
  run(here, "remote", "set-url", "origin", "../origin.git");
});
afterAll(() => rmSync(model, { recursive: true, force: true }));

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "train-test-")));
  cpSync(model, folder, { recursive: true });
  [origin, copy, work] = ["origin.git", "copy.git", "work"].map((name) => join(folder, name)) as [string, string, string];
  hub = new FakeHub();
  trains = open();
});
afterEach(async () => {
  await trains.rest();
  rmSync(folder, { recursive: true, force: true });
});

describe("what a train shows before it starts", () => {
  it("names the order, each commit, the target and the files joined by rule, and writes nothing", async () => {
    pull(1, { "NEWS.md": news("one") });
    pull(2, { "NEWS.md": news("two") });
    const before = run(origin, "for-each-ref");
    const shown = await plan(2, 1);
    expect(shown).toMatchObject({ target: "next", targetSha: at("next"), checks: ["test"], refusal: null });
    expect(shown.cars.map(({ number, head, joined, reason }) => ({ number, head, joined, reason }))).toEqual([
      { number: 2, head: at("b2"), joined: [], reason: null },
      { number: 1, head: at("b1"), joined: ["NEWS.md"], reason: null },
    ]);
    expect(run(origin, "for-each-ref")).toBe(before);
  });

  const withFile = async (file: string | null) => {
    pull(1, { "page.txt": page(3, "one") });
    run(work, "checkout", "-q", "--detach", "origin/next");
    if (file === null) run(work, "rm", "-q", ".multica/train.toml");
    else write(".multica/train.toml", file);
    run(work, "commit", "-qam", "file");
    run(work, "push", "-q", "origin", "HEAD:next");
    return (await plan(1)).refusal;
  };
  it("refuses the default branch", async () => expect(await withFile('target = "main"')).toEqual({ kind: "default_branch", branch: "main" }));
  it("refuses a branch the file closes", async () =>
    expect(await withFile('target = "live"\nclosed = ["live"]')).toEqual({ kind: "closed_branch", branch: "live" }));
  it("refuses without a file", async () => expect(await withFile(null)).toEqual({ kind: "no_file", branch: "next" }));
  it("refuses a file it cannot read", async () => expect(await withFile("target = [")).toMatchObject({ kind: "bad_file" }));

  it("refuses when nothing says which checks must be green, unless the file does", async () => {
    pull(1, { "page.txt": page(3, "one") });
    hub.required = [];
    expect((await plan(1)).refusal).toEqual({ kind: "no_checks", branch: "next" });
    expect(readTrainFile('target = "next"\nchecks = ["build"]').checks).toEqual(["build"]);
  });

  it("says why a pull request cannot take a place", async () => {
    pull(1, { "page.txt": page(1, "one") }, { draft: true });
    pull(2, { "page.txt": page(5, "two") }, { reviewNeeded: true });
    pull(3, { "page.txt": page(10, "three") }, { headRepo: "someone/shop" });
    pull(4, { "page.txt": page(15, "four") }, { base: "live" });
    pull(5, { "page.txt": page(20, "five") });
    const { cars } = await plan(1, 2, 3, 4, 5, 6);
    expect(cars.map(({ reason }) => reason?.kind ?? null)).toEqual(["draft", "review_needed", "other_repository", "other_target", null, "closed"]);
  });

  it("does not start when a commit changed since it was shown", async () => {
    pull(1, { "page.txt": page(3, "one") });
    const shown = await plan(1);
    change("b1", { "page.txt": page(3, "changed") }, "origin/b1");
    await expect(trains.start(shown)).rejects.toThrow("changed");
  });
});

describe("a train", () => {
  it("keeps both sides of the listed files, each entry once, in order, in one round of checks", async () => {
    for (const [number, name] of ["one", "two", "three", "four", "five"].entries())
      pull(number + 1, { "NEWS.md": news(name, "same"), [`${name}.txt`]: name });
    await start(1, 2, 3, 4, 5);
    const train = await ended();
    expect(states(train)).toEqual(Array(5).fill("merged"));
    expect(targetFile("NEWS.md")).toBe(news("one", "two", "three", "four", "five", "same").trim());
    expect(train.rounds).toBe(1);
    expect(hub.merges).toEqual([1, 2, 3, 4, 5]);
  });

  it("puts out a real conflict, names both, and goes on", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(3, "two") });
    pull(3, { "page.txt": page(20, "three") });
    await start(1, 2, 3);
    const train = await ended();
    expect(states(train)).toEqual(["merged", "out", "merged"]);
    expect(train.cars[1]!.reason).toEqual({ kind: "conflict", files: ["page.txt"], with: 1 });
    expect(at("b2")).toBe(train.cars[1]!.head);
  });

  it("waits for the checks, and merges the ones before a red one only", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(12, "two") });
    pull(3, { "page.txt": page(20, "three") });
    hub.verdict = () => "running";
    await start(1, 2, 3);
    await until(({ phase }) => phase === "running");
    await new Promise((next) => setTimeout(next, 200));
    expect(hub.merges).toEqual([]);
    const red = at("b2");
    hub.verdict = (sha) => (sha === red ? "failed" : "passed");
    const train = await ended();
    expect(states(train)).toEqual(["merged", "out", "out"]);
    expect(train.cars.map(({ reason }) => reason)).toEqual([null, { kind: "checks_failed", checks: ["test"] }, { kind: "behind", number: 2 }]);
    // Nothing of the red one reached the target, and it is still not merged there.
    expect(targetFile("page.txt")).toBe(page(3, "one").trim());

    // The third holds the second's commits: alone it is refused, behind the repaired one it goes.
    expect((await plan(3)).cars[0]!.reason).toEqual({ kind: "holds", number: 2 });
    change("b2", { "page.txt": run(origin, "show", "b2:page.txt").replace("two", "repaired") + "\n" }, "origin/b2");
    hub.verdict = () => "passed";
    await start(2, 3);
    expect(states(await ended())).toEqual(["merged", "merged"]);
    expect(targetFile("page.txt").split("\n").filter((line) => !line.startsWith("line"))).toEqual(["one", "repaired", "three"]);
  });

  it("does not count a check that never came", async () => {
    pull(1, { "page.txt": page(3, "one") });
    hub.verdict = () => null;
    await start(1);
    await until((train) => states(train)[0] === "checking");
    await new Promise((next) => setTimeout(next, 250));
    expect(states(await now())).toEqual(["checking"]);
    expect(hub.merges).toEqual([]);
  });

  it("puts out a branch someone pushed to, and keeps their push", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(20, "two") });
    hub.verdict = () => "running";
    await start(1, 2);
    await until(({ rounds }) => rounds === 1);
    change("b2", { "extra.txt": "by hand" }, "origin/b2");
    const pushed = at("b2");
    hub.verdict = () => "passed";
    const train = await ended();
    expect(states(train)).toEqual(["merged", "out"]);
    expect(train.cars[1]!.reason).toEqual({ kind: "pushed" });
    expect(at("b2")).toBe(pushed);
  });

  it("builds again what is not merged when the target moves", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(20, "two") });
    hub.verdict = () => "running";
    await start(1, 2);
    await until(({ rounds }) => rounds === 1);
    const first = at("b2");
    change("next", { "elsewhere.txt": "moved" });
    await until(({ rounds }) => rounds === 2);
    hub.verdict = (sha) => (sha === first ? "failed" : "passed");
    const train = await ended();
    expect(states(train)).toEqual(["merged", "merged"]);
    expect(train.rounds).toBe(2);
    expect(targetFile("elsewhere.txt")).toBe("moved");
  });

  it("stops before the next merge", async () => {
    for (const number of [1, 2, 3, 4, 5]) pull(number, { [`${number}.txt`]: "x" });
    let stopped = Promise.resolve();
    hub.beforeMerge = (number) => {
      if (number === 2) stopped = now().then(({ id }) => trains.stop(id));
    };
    await start(1, 2, 3, 4, 5);
    const train = await ended();
    await stopped;
    expect(train.phase).toBe("stopped");
    expect(hub.merges).toEqual([1, 2]);
    expect(states(train)).toEqual(["merged", "merged", "checking", "checking", "checking"]);
  });

  it("says what GitHub refused", async () => {
    pull(1, { "page.txt": page(3, "one") });
    hub.refuse = "At least 1 approving review is required";
    await start(1);
    expect((await ended()).cars[0]!.reason).toEqual({ kind: "refused", message: hub.refuse });
  });

  it("runs once per target", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(20, "two") });
    hub.verdict = () => "running";
    await start(1);
    await until((train) => states(train)[0] === "checking");
    await expect(start(2)).rejects.toThrow("busy");
  });
});

describe("a target that keeps no merge commit", () => {
  beforeEach(() => void (hub.linear = true));
  const parents = () => run(origin, "rev-list", "--parents", "next").split("\n").map((line) => line.split(" ").length - 1);

  it("squashes them one after the other, each checked on what is really there", async () => {
    for (const [number, name] of ["one", "two", "three"].entries()) pull(number + 1, { "NEWS.md": news(name, "same"), "page.txt": page(3 + 9 * number, name) });
    const checked: string[] = [];
    hub.verdict = (sha) => (checked.push(sha), "passed");
    expect((await plan(1, 2, 3)).squash).toBe(true);
    await start(1, 2, 3);
    const train = await ended();
    expect(states(train)).toEqual(["merged", "merged", "merged"]);
    expect(train.rounds).toBe(2);
    expect(Math.max(...parents())).toBe(1);
    expect(targetFile("NEWS.md")).toBe(news("one", "two", "three", "same").trim());
    // What was checked is what the target became.
    for (const [i, { built }] of train.cars.entries()) {
      expect(checked).toContain(built);
      expect(at(`${built}^{tree}`)).toBe(at(`next~${2 - i}^{tree}`));
    }
  });

  it("checks nothing of the next one before the first is in", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(20, "two") });
    const second = at("b2");
    hub.verdict = () => "running";
    await start(1, 2);
    await until((train) => states(train)[0] === "checking");
    await new Promise((next) => setTimeout(next, 200));
    expect(states(await now())).toEqual(["checking", "waiting"]);
    expect(at("b2")).toBe(second);
  });

  it("goes on after a red one and after a conflict, and names what the conflict is with before it starts", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(12, "two") });
    pull(3, { "page.txt": page(3, "three") });
    pull(4, { "page.txt": page(25, "four") });
    expect((await plan(1, 2, 3, 4)).cars.map(({ reason }) => reason)).toEqual([null, null, { kind: "conflict", files: ["page.txt"], with: 1 }, null]);
    hub.verdict = (sha) => (run(origin, "show", `${sha}:page.txt`).includes("two") ? "failed" : "passed");
    await start(1, 2, 3, 4);
    const train = await ended();
    expect(states(train)).toEqual(["merged", "out", "out", "merged"]);
    expect(train.cars[1]!.reason).toEqual({ kind: "checks_failed", checks: ["test"] });
    expect(targetFile("page.txt").split("\n").filter((line) => !line.startsWith("line"))).toEqual(["one", "four"]);
  });

  it("builds the one being checked again when the target moves", async () => {
    pull(1, { "page.txt": page(3, "one") });
    hub.verdict = () => "running";
    await start(1);
    await until(({ rounds, phase }) => rounds === 0 && phase === "running");
    change("next", { "elsewhere.txt": "moved" });
    await until(({ rounds }) => rounds === 1);
    hub.verdict = () => "passed";
    expect(states(await ended())).toEqual(["merged"]);
    expect(targetFile("elsewhere.txt")).toBe("moved");
  });

  it("takes one made on another, before or after that one was squashed by hand", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": run(origin, "show", "b1:page.txt").replace("line 20", "two") + "\n" }, {}, "origin/b1");
    hub.verdict = () => "failed";
    await start(1, 2);
    expect((await ended()).cars[1]!.reason).toEqual({ kind: "behind", number: 1 });
    expect((await plan(2)).cars[0]!.reason).toEqual({ kind: "holds", number: 1 });
    await hub.merge(REPO, 1, at("b1"), true);
    hub.verdict = () => "passed";
    await start(2);
    expect(states(await ended())).toEqual(["merged"]);
    expect(targetFile("page.txt").split("\n").filter((line) => !line.startsWith("line"))).toEqual(["one", "two"]);
  });

  it("is squashed too when the repository allows nothing else, and refused when it allows neither", async () => {
    hub.linear = false;
    hub.about = { ...hub.about, mergeCommits: false };
    pull(1, { "page.txt": page(3, "one") });
    expect((await plan(1)).squash).toBe(true);
    hub.about = { ...hub.about, squash: false };
    expect((await plan(1)).refusal).toEqual({ kind: "no_method", branch: "next" });
  });
});

describe.each([false, true])("the app closed in the middle, squashed: %s", (squashed) => {
  beforeEach(() => void (hub.linear = squashed));

  /** Everything the train sees or does goes through here, so each call is a place to be cut. */
  async function cutAt(step: number): Promise<{ cut: boolean; page: string }> {
    let calls = 0;
    let cut = false;
    const real = hub;
    const dying = new Proxy(real, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown;
        if (key !== "pulls" && key !== "checks" && key !== "merge") return value;
        return async (...args: unknown[]) => {
          const mine = ++calls;
          if (cut) return new Promise(() => {});
          const answer = await (value as (...a: unknown[]) => Promise<unknown>)(...args);
          // The answer never comes back: what was done on GitHub is done.
          if (mine === step) {
            cut = true;
            return new Promise(() => {});
          }
          return answer;
        };
      },
    });
    const shown: TrainPlan = await trains.plan({ repo: REPO, projectId: null, cars: [1, 2, 3].map((number) => ({ number, issueId: "" })) });
    const file = join(folder, "trains.json");
    const dead = new Trains({ file, hub: async () => (dying as unknown as TrainHub), rootOf: async () => copy, onChange: () => {}, pollMs: 5 });
    await dead.start(shown);
    for (let i = 0; i < 1000 && !cut; i++) {
      await new Promise((next) => setTimeout(next, 5));
      if (!isTrainLive((await dead.list())[0]!)) break;
    }
    trains = open();
    const train = await ended();
    expect(states(train)).toEqual(["merged", "merged", "merged"]);
    expect(real.merges).toEqual([1, 2, 3]);
    return { cut, page: targetFile("page.txt") };
  }

  // 1 is the plan's own look; from 2 on, the train's.
  it.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])("ends the same, cut at call %i", async (step) => {
    pull(1, { "page.txt": page(3, "one"), "NEWS.md": news("one") });
    pull(2, { "page.txt": page(12, "two"), "NEWS.md": news("two") });
    pull(3, { "page.txt": page(25, "three"), "NEWS.md": news("three") });
    const { page: result } = await cutAt(step);
    expect(result.split("\n").filter((line) => !line.startsWith("line"))).toEqual(["one", "two", "three"]);
    expect(targetFile("NEWS.md")).toBe(news("one", "two", "three").trim());
  });

  it("knows its own commits when it was cut right after the push", async () => {
    pull(1, { "page.txt": page(3, "one") });
    pull(2, { "page.txt": page(12, "two") });
    hub.verdict = () => "running";
    if (squashed) change("next", { "elsewhere.txt": "moved" });
    const second = at("b2");
    await start(1, 2);
    await until(({ rounds }) => rounds === 1);
    await trains.rest();
    const file = join(folder, "trains.json");
    const kept = JSON.parse(readFileSync(file, "utf-8")) as { rounds: number; cars: { sent: boolean; state: string }[] }[];
    kept[0]!.rounds = 0;
    for (const car of kept[0]!.cars) Object.assign(car, { sent: false, state: "waiting" });
    writeFileSync(file, JSON.stringify(kept));
    const before = at("b2");
    hub.verdict = () => "passed";
    trains = open();
    expect(states(await ended())).toEqual(["merged", "merged"]);
    expect(at("b2") === before).toBe(!squashed);
    expect(before === second).toBe(squashed);
  });
});

describe("joinText", () => {
  const stop = (target: string, branch: string) => `${"<".repeat(40)} a\n${target}\n${"=".repeat(40)}\n${branch}\n${">".repeat(40)} b`;
  it("puts an entry under its own title", () =>
    expect(joinText(stop("### Added\n- a\n\n### Fixed\n- b", "### Added\n- c"))).toBe("### Added\n- a\n- c\n\n### Fixed\n- b"));
  it("keeps the lines of an entry together, and drops one that is already there", () =>
    expect(joinText(stop("- a\n  more\n- b", "- b\n- a\n  other"))).toBe("- a\n  more\n- b\n- a\n  other"));
});

it("counts a check started again by its last run", () => {
  const check = (id: number, conclusion: string | null, name = "test") => ({ id, name, status: conclusion ? "completed" : "in_progress", conclusion, app: { id: 1 } });
  expect(latestChecks([check(2, "success"), check(1, "failure"), check(3, null, "lint")])).toEqual([
    { name: "test", state: "passed" },
    { name: "lint", state: "running" },
  ]);
});
