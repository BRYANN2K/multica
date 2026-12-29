// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PromiseCheck, PromiseResult, PromiseRunState } from "@multica/core/projects/promises";
import { makeBox, runInBox } from "./promise-box";
import { PromiseRuns } from "./promise-runs";

let folder = "";
let origin = "";
let work = "";
let busy = false;
let states: PromiseRunState[] = [];
let runs: PromiseRuns;

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A merge into the branch. */
function merge(files: Record<string, string>, title: string): string {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text);
  git(work, "add", "-A");
  git(work, "commit", "-q", "--allow-empty", "-m", title);
  git(work, "push", "-q", "origin", "HEAD:next");
  return git(work, "rev-parse", "HEAD");
}

const make = () =>
  new PromiseRuns({
    file: join(folder, "promises.json"),
    folder: join(folder, "runs"),
    rootOf: async () => origin,
    isBusy: async () => busy,
    onChange: (state) => states.push(structuredClone(state)),
    busyMs: 30,
  });

const check = (key: string, command: string, commit: string): PromiseCheck => ({ key, repo: "acme/shop", branch: "next", commit, command });
const result = async (key: string): Promise<PromiseResult | undefined> => (await runs.state()).results.find((r) => r.key === key);
const settled = (key: string, sha = git(work, "rev-parse", "HEAD")) =>
  vi.waitFor(async () => {
    const found = await result(key);
    expect(found?.sha).toBe(sha);
    return found!;
  }, { timeout: 20_000, interval: 30 });

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "promises-")));
  origin = join(folder, "origin.git");
  work = join(folder, "work");
  git(folder, "init", "-q", "--bare", "-b", "next", origin);
  git(origin, "remote", "add", "origin", origin);
  git(folder, "clone", "-q", origin, work);
  git(work, "config", "user.name", "Ada");
  git(work, "config", "user.email", "ada@example.com");
  busy = false;
  states = [];
  runs = make();
});
afterEach(async () => {
  await runs.rest();
  rmSync(folder, { recursive: true, force: true });
});

describe("the commands of the promises", () => {
  it("holds, then names the merge it stopped with", async () => {
    const first = merge({ "page.txt": "open" }, "The page opens");
    await runs.watch("w", [check("a", "grep -q open page.txt", first)], 1);
    expect(await settled("a")).toMatchObject({ verdict: "held", good: first, culprit: null });

    merge({ "other.txt": "1" }, "Second");
    const third = merge({ "page.txt": "shut" }, "Third");
    merge({ "other.txt": "2" }, "Fourth");
    const last = merge({ "other.txt": "3" }, "Fifth");
    await runs.run();
    expect(await settled("a")).toMatchObject({ verdict: "broken", culprit: { sha: third, title: "Third" } });

    // Another merge that changes nothing keeps the same one named.
    merge({ "other.txt": "4" }, "Sixth");
    await runs.run();
    expect(await settled("a")).toMatchObject({ verdict: "broken", culprit: { sha: third } });
    merge({ "page.txt": "open" }, "Repaired");
    await runs.run();
    expect(await settled("a")).toMatchObject({ verdict: "held", culprit: null });
    expect(last).not.toBe(third);
  }, 30_000);

  it("looks from the merge of the card when it never ran before", async () => {
    const first = merge({ "page.txt": "open" }, "First");
    const second = merge({ "page.txt": "shut" }, "Second");
    merge({ "other.txt": "1" }, "Third");
    await runs.watch("w", [check("a", "grep -q open page.txt", first)], 1);
    expect(await settled("a")).toMatchObject({ verdict: "broken", good: first, culprit: { sha: second } });
  }, 30_000);

  it("says unstable when the second run passes, and accuses nobody", async () => {
    const first = merge({ "page.txt": "open" }, "First");
    // The home of the box stays between two runs, the code does not.
    await runs.watch("w", [check("a", "test -f ~/ran || { touch ~/ran; exit 1; }", first)], 1);
    expect(await settled("a")).toMatchObject({ verdict: "unstable", culprit: null });
  }, 30_000);

  it("never calls broken what has not passed on this computer", async () => {
    const first = merge({ "page.txt": "open" }, "First");
    merge({ "page.txt": "wide open" }, "Second");
    await runs.watch("w", [check("a", "echo no such tool; exit 3", first)], 1);
    expect(await settled("a")).toMatchObject({ verdict: "never", culprit: null, output: "no such tool\n" });
  }, 30_000);

  it("waits for the agents, then tries two at a time", async () => {
    const first = merge({ "page.txt": "open" }, "First");
    busy = true;
    await runs.watch("w", ["a", "b", "c", "d", "e"].map((key) => check(key, "sleep 0.05", first)), 1);
    await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ held: true, waiting: 5, results: [] }));
    busy = false;
    await Promise.all(["a", "b", "c", "d", "e"].map((key) => settled(key)));
    expect(Math.max(...states.map(({ running }) => running.length))).toBe(2);
  }, 30_000);

  it("stops between two commands when an agent starts, and goes on later", async () => {
    const keys = [..."abcdefgh"];
    const first = merge({ "page.txt": "open" }, "First");
    await runs.watch("w", keys.map((key) => check(key, "sleep 0.2", first)), 1);
    await vi.waitFor(async () => expect((await runs.state()).results.length).toBeGreaterThan(0), { timeout: 10_000 });
    busy = true;
    await vi.waitFor(async () => expect((await runs.state()).held).toBe(true), { timeout: 10_000 });
    expect((await runs.state()).results.length).toBeLessThan(keys.length);
    busy = false;
    await Promise.all(keys.map((key) => settled(key)));
  }, 30_000);

  it("keeps its results when the app is closed", async () => {
    const first = merge({ "page.txt": "open" }, "First");
    await runs.watch("w", [check("a", "true", first)], 1);
    await settled("a");
    await runs.rest();
    runs = make();
    expect(await result("a")).toMatchObject({ verdict: "held", good: first });
    states = [];
    await runs.watch("w", [check("a", "true", first)], 1);
    await vi.waitFor(() => expect(states.length).toBeGreaterThan(0));
    expect(states.every(({ running }) => running.length === 0)).toBe(true);
  }, 30_000);

  it("does not look when it is switched off", async () => {
    const first = merge({ "page.txt": "open" }, "First");
    await runs.watch("w", [check("a", "true", first)], 0);
    await new Promise((done) => setTimeout(done, 200));
    expect(await result("a")).toBeUndefined();
  });
});

describe.runIf(process.platform === "darwin")("the box a command runs in", () => {
  it("shows no secret, and nothing of the person's folders", async () => {
    const home = join(folder, "person");
    mkdirSync(home);
    writeFileSync(join(home, "key"), "s3cret");
    process.env.PROMISE_SECRET = "s3cret";
    mkdirSync(join(home, "box", "code"), { recursive: true });
    const box = await makeBox(join(home, "box"), home);
    const { signal } = new AbortController();
    const sh = (script: string) => runInBox(box, ["/bin/sh", "-c", script], signal);

    const { ok, output } = await sh(`env; pwd; cat '${home}/key'`);
    delete process.env.PROMISE_SECRET;
    expect(ok).toBe(false);
    expect(output).not.toContain("s3cret");
    expect(output).toContain("Operation not permitted");
    expect(output).toContain(box.code);
    expect(output).toContain(`HOME=${box.folder}/home`);

    await sh(`echo x > '${home}/left'; echo x > '${folder}/left'; echo x > ~/here`);
    expect([existsSync(join(home, "left")), existsSync(join(folder, "left"))]).toEqual([false, false]);
    expect(readFileSync(join(box.folder, "home", "here"), "utf-8")).toBe("x\n");
    expect((await sh(`kill -0 ${process.pid}`)).ok).toBe(false);
    expect((await sh("sleep 5 & kill $!")).ok).toBe(true);
    expect((await sh("open -g -a TextEdit")).ok).toBe(false);
  });
});
