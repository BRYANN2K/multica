import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGit } from "./git";
import { plainText, printedAddress, PullRuns } from "./pull-runs";

const SERVER = `
const http = require("node:http"), fs = require("node:fs");
const count = Number(fs.existsSync("data") ? fs.readFileSync("data", "utf-8") : 0) + 1;
fs.writeFileSync("data", String(count));
http.createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(
  JSON.stringify({ text: TEXT, count, secret: process.env.SECRET_OF_THE_APP ?? null }),
)).listen(process.env.VITE_PORT);
http.createServer((_, res) => res.end("api")).listen(process.env.PORT);
console.log("ready");
`;

let base: string;
let root: string;
let runs: PullRuns;
const key = "acme/app#12";

async function commit(text: string, dev = "node server.js"): Promise<string> {
  await writeFile(join(root, "server.js"), SERVER.replace("TEXT", JSON.stringify(text)));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "app", version: "1.0.0", scripts: { dev } }));
  await writeFile(
    join(root, "package-lock.json"),
    JSON.stringify({ name: "app", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "app", version: "1.0.0" } } }),
  );
  await runGit(root, ["add", "-A"]);
  await runGit(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", text]);
  return (await runGit(root, ["rev-parse", "HEAD"])).trim();
}

const run = () => runs.list().find((one) => one.key === key);
const page = async () => (await (await fetch(run()!.url)).json()) as { text: string; count: number; secret: string | null };

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "pull-runs-"));
  root = join(base, "repo");
  await mkdir(root);
  await runGit(root, ["init", "-q"]);
  runs = new PullRuns(() => {}, join(base, "runs"));
});

afterEach(async () => {
  await runs.stop(key);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true, maxRetries: 5 });
});

it("runs the commit asked for, keeps its data, and leaves the checkout alone", { timeout: 60_000 }, async () => {
  vi.stubEnv("SECRET_OF_THE_APP", "x");
  const first = await commit("one");
  const second = await commit("two");
  await runs.start({ key, root, sha: first });
  expect(run()).toMatchObject({ phase: "running", sha: first });
  expect(await page()).toEqual({ text: "one", count: 1, secret: null });

  await runs.start({ key, root, sha: second });
  expect(await page()).toEqual({ text: "two", count: 2, secret: null });
  expect((await runGit(root, ["status", "--porcelain"])).trim()).toBe("");

  const { url } = run()!;
  await runs.stop(key);
  expect(run()).toMatchObject({ phase: "stopped", url: "" });
  await expect(fetch(url)).rejects.toThrow();
});

it("says why an app did not start, with its log", { timeout: 60_000 }, async () => {
  const sha = await commit("broken", "node -e \"console.log('no database'); process.exit(3)\"");
  await runs.start({ key, root, sha });
  expect(run()).toMatchObject({ phase: "failed", reason: "It stopped while starting" });
  expect(runs.log(key)).toContain("no database");
});

it("can be stopped, or started on another commit, while it is starting", { timeout: 60_000 }, async () => {
  const silent = await commit("silent", 'node -e "setInterval(() => {}, 1000)"');
  const good = await commit("good");
  const starting = runs.start({ key, root, sha: silent });
  await vi.waitFor(() => expect(run()?.phase).toBe("start"), 30_000);
  await runs.start({ key, root, sha: good });
  await starting;
  expect(await page()).toMatchObject({ text: "good" });
});

it("stops what nobody looks at any more", { timeout: 60_000 }, async () => {
  await runs.start({ key, root, sha: await commit("one") });
  const { url } = run()!;
  const later = Date.now() + 40 * 60_000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  await runs.sweep([`${url}/some/page`], 30);
  expect(run()?.phase).toBe("running");
  vi.spyOn(Date, "now").mockReturnValue(later + 31 * 60_000);
  await runs.sweep(["https://example.com/"], 0);
  expect(run()?.phase).toBe("running");
  await runs.sweep(["https://example.com/"], 30);
  vi.restoreAllMocks();
  expect(run()).toMatchObject({ phase: "stopped", reason: "Stopped after 30 minutes without a visit" });
});

it("knows which commits can run", async () => {
  const sha = await commit("one");
  expect(await runs.can(root, sha)).toBe(true);
  expect(await runs.can(root, "0".repeat(40))).toBe(false);
});

it("removes folders nobody ran for a week", async () => {
  const folder = join(base, "runs");
  for (const name of ["old", "recent"]) await mkdir(join(folder, name), { recursive: true });
  const old = new Date(Date.now() - 8 * 24 * 60 * 60_000);
  await utimes(join(folder, "old"), old, old);
  await runs.tidy();
  expect(await readdir(folder)).toEqual(["recent"]);
});

it("says what it keeps, and deletes it when it is not running", { timeout: 60_000 }, async () => {
  await runs.start({ key, root, sha: await commit("one") });
  const [kept] = await runs.kept();
  expect(kept).toMatchObject({ name: "acme-app-12", label: "acme-app #12", inUse: true });
  expect(kept!.bytes).toBeGreaterThan(0);
  await expect(runs.remove("acme-app-12")).rejects.toThrow("Stop it first");
  await expect(runs.remove("../repo")).rejects.toThrow();
  await runs.stop(key);
  await runs.remove("acme-app-12");
  expect(await runs.kept()).toEqual([]);
});

it("reads the address a coloured dev server prints", () => {
  const log = "  \u001b[32m➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m4702\u001b[22m/\u001b[39m\r\n";
  expect(printedAddress(log)).toBe("http://localhost:4702");
  expect(plainText(log)).toBe("  ➜  Local:   http://localhost:4702/\n");
});
