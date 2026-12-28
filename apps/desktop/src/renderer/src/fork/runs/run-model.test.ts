import { expect, it } from "vitest";
import type { ForkRun } from "@shared/fork-runs";
import type { IssuePull } from "../shared/issue-pulls";
import { isPassing, passingLabel, plainTitle, pullsToRun } from "./run-model";

const pull = (number: number, state: string, author = "Ada", merged_at: string | null = null) =>
  ({
    key: `acme/app#${number}`,
    open: state === "open",
    pr: { number, state, author_login: author, merged_at },
    code: { ok: true, headSha: "a" },
  }) as unknown as IssuePull;
const numbers = (pulls: IssuePull[]) => pulls.map(({ pr }) => pr.number);

it("offers the open pull requests of the reader, and nobody else's", () => {
  const pulls = [pull(1, "open"), pull(2, "open", "someone"), pull(3, "merged"), pull(4, "closed")];
  expect(numbers(pullsToRun(pulls, "ada", []))).toEqual([1]);
  expect(pullsToRun(pulls, undefined, [])).toEqual([]);
});

it("offers what was merged last once everything is in", () => {
  const pulls = [pull(1, "merged", "Ada", "2026-01-02"), pull(2, "merged", "Ada", "2026-01-03"), pull(3, "closed")];
  expect(numbers(pullsToRun(pulls, "ada", []))).toEqual([2]);
  const up = [{ key: "acme/app#1", phase: "running" } as ForkRun];
  expect(numbers(pullsToRun(pulls, "ada", up))).toEqual([1, 2]);
});

it("leaves out code that could not be read", () => {
  expect(pullsToRun([{ ...pull(1, "open"), code: null }], "ada", [])).toEqual([]);
});

it("folds servers nobody declared, unless they stay", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const env = { source: "detected", started_at: "2026-01-01T11:58:00Z", ended_at: null } as const;
  expect(isPassing(env, now)).toBe(true);
  expect(isPassing({ ...env, started_at: "2026-01-01T11:00:00Z" }, now)).toBe(false);
  expect(isPassing({ ...env, started_at: "2026-01-01T09:00:00Z", ended_at: "2026-01-01T11:00:00Z" }, now)).toBe(true);
  expect(isPassing({ ...env, source: "config" }, now)).toBe(false);
  expect([passingLabel(1), passingLabel(4)]).toEqual(["1 test server hidden", "4 test servers hidden"]);
});

it("says what a pull request does, without its prefix", () => {
  expect(plainTitle("fix(ui)!: say when a press failed")).toBe("Say when a press failed");
  expect(plainTitle("Zoom: keep the cursor")).toBe("Zoom: keep the cursor");
});
