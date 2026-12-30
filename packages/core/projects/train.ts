// The merge train: approved pull requests of one repository that go to the
// same branch, in order, after one click. The desktop app runs it; everything
// here is what the plan shows of it.

import type { Issue, IssuePullRequestSummary, IssueWorkflow } from "../types";
import { stepAsk, type PlanCard } from "./plan";

/** Where a repository says how its train works, read on the branch it goes to. */
export const TRAIN_FILE = ".multica/train.toml";

/** The card's metadata that keeps the number of a pull request chosen for the next train. */
export const NEXT_TRAIN_KEY = "next_train";
export const isForNextTrain = (issue: Pick<Issue, "metadata">, number: number): boolean => issue.metadata?.[NEXT_TRAIN_KEY] === number;

/** Why a pull request cannot take a place, or lost it. The words are the page's. */
export type TrainReason =
  /** It stops on a file no rule joins. `with` is the pull request it stops against, null for the target itself. */
  | { kind: "conflict"; files: string[]; with: number | null }
  | { kind: "checks_failed"; checks: string[] }
  /** Someone else changed its branch since the train was built. */
  | { kind: "pushed" }
  /** Its branch already holds the commits of a pull request that is not merged and not ahead of it. */
  | { kind: "holds"; number: number }
  /** It was built on a pull request that left the train. */
  | { kind: "behind"; number: number }
  | { kind: "closed" }
  | { kind: "draft" }
  | { kind: "review_needed" }
  /** It goes to another branch than the target. */
  | { kind: "other_target"; branch: string }
  /** Its branch is in a repository this account does not push to. */
  | { kind: "other_repository" }
  /** GitHub said no, in its own words. */
  | { kind: "refused"; message: string };

/** Why no train can start at all. */
export type TrainRefusal =
  | { kind: "no_file"; branch: string }
  | { kind: "bad_file"; message: string }
  | { kind: "no_target" }
  | { kind: "default_branch"; branch: string }
  | { kind: "closed_branch"; branch: string }
  /** Nothing says which checks must be green. */
  | { kind: "no_checks"; branch: string }
  | { kind: "no_push" }
  /** The target takes neither merge commits nor squashes. */
  | { kind: "no_method"; branch: string }
  | { kind: "no_copy" }
  | { kind: "not_signed_in" };

export interface TrainCar {
  number: number;
  title: string;
  url: string;
  branch: string;
  /** The commit that was approved. */
  head: string;
  /** The card, so it can be told what happened. */
  issueId: string;
}

export interface TrainPlanCar extends TrainCar {
  reason: TrainReason | null;
  /** Files where both sides are kept. */
  joined: string[];
}

/** What a train would do, before anything is written. */
export interface TrainPlan {
  repo: string;
  /** Where it was prepared, so it is shown there. */
  projectId: string | null;
  target: string;
  targetSha: string;
  /** The target keeps no merge commit: each one is squashed, and checked after the one before is in. */
  squash: boolean;
  checks: string[];
  cars: TrainPlanCar[];
  refusal: TrainRefusal | null;
}

export type TrainCarState = "waiting" | "checking" | "merged" | "out";

export interface TrainRunCar extends TrainPlanCar {
  state: TrainCarState;
  /** The commit the train made of it: its own, the target and those before it. */
  built: string | null;
  checksDone: number;
}

export type TrainPhase = "building" | "running" | "stopping" | "stopped" | "done";

export interface TrainRun {
  id: string;
  repo: string;
  projectId: string | null;
  target: string;
  squash: boolean;
  checks: string[];
  phase: TrainPhase;
  cars: TrainRunCar[];
  startedAt: number;
  endedAt: number | null;
  /** Times the branches were built, so the checks started. */
  rounds: number;
  /** What keeps it from going on right now, in the words of git or GitHub. */
  error: string;
}

export interface TrainRequestCar {
  number: number;
  issueId: string;
}

export interface TrainRequest {
  /** `owner/name`. */
  repo: string;
  projectId: string | null;
  cars: TrainRequestCar[];
}

export interface TrainApi {
  plan: (request: TrainRequest) => Promise<TrainPlan>;
  /** Starts what was shown: refused when a commit, the target or its checks changed since. */
  start: (plan: TrainPlan) => Promise<TrainRun>;
  stop: (id: string) => Promise<void>;
  list: () => Promise<TrainRun[]>;
  onChange: (callback: (runs: TrainRun[]) => void) => () => void;
}

export const isTrainLive = (run: Pick<TrainRun, "phase">): boolean =>
  run.phase === "building" || run.phase === "running" || run.phase === "stopping";

type TrainPull = Pick<IssuePullRequestSummary, "provider" | "repo_owner" | "repo_name" | "number" | "title" | "state">;

/** A pull request of a project that a train could take. */
export interface TrainCandidate {
  number: number;
  title: string;
  /** The open cards it is linked to. */
  cards: Issue[];
  /** Each of them is where a person reviews. What its last check says is read apart. */
  inReview: boolean;
}

export interface TrainCandidates {
  /** `owner/name`. */
  repo: string;
  pulls: TrainCandidate[];
}

/** The open pull requests of these cards, by repository, in the order the cards are given. */
export function trainCandidates(
  cards: readonly PlanCard[],
  pullsByIssue: Readonly<Record<string, readonly TrainPull[]>>,
  workflowOf: (issue: Issue) => IssueWorkflow | null,
): TrainCandidates[] {
  const repos = new Map<string, Map<number, TrainCandidate>>();
  for (const { issue } of cards) {
    for (const pull of pullsByIssue[issue.id] ?? []) {
      if (pull.provider !== "github" || (pull.state !== "open" && pull.state !== "draft")) continue;
      const repo = `${pull.repo_owner}/${pull.repo_name}`;
      const pulls = repos.get(repo) ?? new Map<number, TrainCandidate>();
      repos.set(repo, pulls);
      const found = pulls.get(pull.number) ?? { number: pull.number, title: pull.title, cards: [], inReview: true };
      found.cards.push(issue);
      found.inReview &&= pull.state === "open" && stepAsk(workflowOf(issue), issue.status) === "review";
      pulls.set(pull.number, found);
    }
  }
  return [...repos].map(([repo, pulls]) => ({ repo, pulls: [...pulls.values()] }));
}
