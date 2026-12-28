import type { IssueEnvironment } from "@multica/core/types";
import type { ForkRun } from "@shared/fork-runs";
import { readCode, type IssuePull } from "../shared/issue-pulls";

/** A server found running for less than this is most likely a test's. */
const PASSING_MS = 5 * 60_000;

/**
 * Servers nobody declared, seen while an agent worked: once over, they cannot
 * be started again, and most of them were a test's.
 */
export const isPassing = (env: Pick<IssueEnvironment, "source" | "started_at" | "ended_at">, now: number): boolean =>
  env.source === "detected" && (env.ended_at !== null || now - new Date(env.started_at).getTime() < PASSING_MS);

export const passingLabel = (count: number) => `${count} test ${count === 1 ? "server" : "servers"} hidden`;

export const isBusy = (run: ForkRun | undefined) =>
  run?.phase === "code" || run?.phase === "install" || run?.phase === "start";
export const isUp = (run: ForkRun | undefined) => isBusy(run) || run?.phase === "running";

/**
 * The pull requests worth running: the reader's own, since their code runs on
 * this machine. The open ones, or what was merged last when all of them are in.
 */
export function pullsToRun(pulls: IssuePull[], login: string | undefined, runs: ForkRun[]): IssuePull[] {
  const own = pulls.filter(
    (pull) => readCode(pull) && login && pull.pr.author_login?.toLowerCase() === login.toLowerCase(),
  );
  const merged = own
    .filter(({ pr }) => pr.state === "merged")
    .sort((a, b) => (b.pr.merged_at ?? "").localeCompare(a.pr.merged_at ?? ""));
  const offered = own.some(({ open }) => open) ? own.filter(({ open }) => open) : merged.slice(0, 1);
  return own.filter((pull) => offered.includes(pull) || isUp(runs.find(({ key }) => key === pull.key)));
}

/** Without the `fix(scope):` a changelog wants, which takes half a narrow row. */
export function plainTitle(title: string): string {
  const said = title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/, "");
  return said.charAt(0).toUpperCase() + said.slice(1);
}
