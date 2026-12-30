// What the train asks GitHub. It reads, and it merges one pull request at a
// time, only if its head is still the commit given.

const API = "https://api.github.com";
const TIMEOUT_MS = 20_000;

export interface HubPull {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  head: string;
  branch: string;
  /** `owner/name` of the repository its branch is in. */
  headRepo: string | null;
  base: string;
  /** The repository asks for a review it does not have, or one asked for changes. */
  reviewNeeded: boolean;
  /** The commit it was merged with. */
  mergeCommit: string | null;
}

export interface HubCheck {
  name: string;
  state: "running" | "passed" | "failed";
}

export interface HubRepository {
  defaultBranch: string;
  canPush: boolean;
  mergeCommits: boolean;
  squash: boolean;
}

/** GitHub answered, and the answer is no. */
export class HubRefusal extends Error {}

export interface TrainHub {
  repository(repo: string): Promise<HubRepository>;
  /** Names of the checks a branch asks for before a merge. */
  requiredChecks(repo: string, branch: string): Promise<string[]>;
  /** Whether a branch refuses merge commits. */
  isLinear(repo: string, branch: string): Promise<boolean>;
  pulls(repo: string, numbers: number[]): Promise<Map<number, HubPull>>;
  checks(repo: string, sha: string): Promise<HubCheck[]>;
  /** The commit it made on the target. */
  merge(repo: string, number: number, sha: string, squash: boolean): Promise<string>;
}

interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  app: { id: number } | null;
}

const PASSED = new Set(["success", "neutral", "skipped"]);

const PULL_FIELDS =
  "number title url state isDraft headRefOid headRefName baseRefName reviewDecision headRepository { nameWithOwner } mergeCommit { oid }";

interface PullNode {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  headRefOid: string;
  headRefName: string;
  baseRefName: string;
  reviewDecision: string | null;
  headRepository: { nameWithOwner: string } | null;
  mergeCommit: { oid: string } | null;
}

export class GitHubTrain implements TrainHub {
  constructor(private readonly token: string) {}

  /** `without` is the answer when GitHub keeps this from the account's plan. */
  private async ask<T>(path: string, method = "GET", body?: object, without?: T): Promise<T> {
    const response = await fetch(API + path, {
      method,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${this.token}` },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
    if (response.ok && answer) return answer;
    if (response.status === 403 && without !== undefined) return without;
    const message = answer?.message ?? `GitHub answered ${response.status}`;
    if ([405, 409, 422].includes(response.status)) throw new HubRefusal(message);
    throw new Error(message);
  }

  async repository(repo: string): Promise<HubRepository> {
    const found = await this.ask<{ default_branch: string; allow_merge_commit?: boolean; allow_squash_merge?: boolean; permissions?: { push?: boolean } }>(`/repos/${repo}`);
    return {
      defaultBranch: found.default_branch,
      canPush: found.permissions?.push === true,
      mergeCommits: found.allow_merge_commit !== false,
      squash: found.allow_squash_merge !== false,
    };
  }

  async requiredChecks(repo: string, branch: string): Promise<string[]> {
    const name = encodeURIComponent(branch);
    const [about, rules] = await Promise.all([
      this.ask<{ protection?: { required_status_checks?: { contexts?: string[] } } }>(`/repos/${repo}/branches/${name}`),
      this.ask<{ type: string; parameters?: { required_status_checks?: { context: string }[] } }[]>(`/repos/${repo}/rules/branches/${name}?per_page=100`, "GET", undefined, []),
    ]);
    return [
      ...new Set([
        ...(about.protection?.required_status_checks?.contexts ?? []),
        ...rules.flatMap(({ parameters }) => parameters?.required_status_checks?.map(({ context }) => context) ?? []),
      ]),
    ];
  }

  /** Asked this way, no admin right is needed to know. */
  async isLinear(repo: string, branch: string): Promise<boolean> {
    const [owner, name] = repo.split("/");
    const query = `query ($owner: String!, $name: String!, $ref: String!) { repository(owner: $owner, name: $name) {
      ref(qualifiedName: $ref) { refUpdateRule { requiresLinearHistory } }
    } }`;
    const answer = await this.ask<{
      data?: { repository: { ref: { refUpdateRule: { requiresLinearHistory: boolean } | null } | null } | null };
      errors?: { message: string }[];
    }>("/graphql", "POST", { query, variables: { owner, name, ref: `refs/heads/${branch}` } });
    const found = answer.data?.repository;
    if (!found) throw new Error(answer.errors?.[0]?.message ?? "GitHub gave no answer");
    return found.ref?.refUpdateRule?.requiresLinearHistory === true;
  }

  async pulls(repo: string, numbers: number[]): Promise<Map<number, HubPull>> {
    if (numbers.length === 0) return new Map();
    const [owner, name] = repo.split("/");
    const query = `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
      ${numbers.map((number) => `p${Number(number)}: pullRequest(number: ${Number(number)}) { ${PULL_FIELDS} }`).join("\n")}
    } }`;
    const answer = await this.ask<{ data?: { repository: Record<string, PullNode | null> | null }; errors?: { message: string }[] }>(
      "/graphql",
      "POST",
      { query, variables: { owner, name } },
    );
    const found = answer.data?.repository;
    if (!found) throw new Error(answer.errors?.[0]?.message ?? "GitHub gave no answer");
    return new Map(
      Object.values(found).flatMap((pull) =>
        pull
          ? [
              [
                pull.number,
                {
                  number: pull.number,
                  title: pull.title,
                  url: pull.url,
                  state: pull.state.toLowerCase() as HubPull["state"],
                  draft: pull.isDraft,
                  head: pull.headRefOid,
                  branch: pull.headRefName,
                  headRepo: pull.headRepository?.nameWithOwner ?? null,
                  base: pull.baseRefName,
                  reviewNeeded: pull.reviewDecision === "REVIEW_REQUIRED" || pull.reviewDecision === "CHANGES_REQUESTED",
                  mergeCommit: pull.mergeCommit?.oid ?? null,
                },
              ] as const,
            ]
          : [],
      ),
    );
  }

  async checks(repo: string, sha: string): Promise<HubCheck[]> {
    const runs: CheckRun[] = [];
    for (let page = 1; ; page++) {
      const { check_runs, total_count } = await this.ask<{ total_count: number; check_runs: CheckRun[] }>(
        `/repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`,
      );
      runs.push(...check_runs);
      if (check_runs.length === 0 || runs.length >= total_count) break;
    }
    const { statuses } = await this.ask<{ statuses: { context: string; state: string }[] }>(`/repos/${repo}/commits/${sha}/status?per_page=100`);
    return [
      ...latestChecks(runs),
      ...statuses.map(({ context, state }): HubCheck => ({
        name: context,
        state: state === "success" ? "passed" : state === "pending" ? "running" : "failed",
      })),
    ];
  }

  async merge(repo: string, number: number, sha: string, squash: boolean): Promise<string> {
    const done = await this.ask<{ sha: string }>(`/repos/${repo}/pulls/${number}/merge`, "PUT", { sha, merge_method: squash ? "squash" : "merge" });
    return done.sha;
  }
}

/** A check started again counts once, by its last run. */
export function latestChecks(runs: CheckRun[]): HubCheck[] {
  const last = new Map<string, CheckRun>();
  for (const run of runs) {
    const key = `${run.app?.id ?? ""} ${run.name}`;
    if ((last.get(key)?.id ?? -1) < run.id) last.set(key, run);
  }
  return [...last.values()].map(({ name, status, conclusion }) => ({
    name,
    state: status !== "completed" ? "running" : PASSED.has(conclusion ?? "") ? "passed" : "failed",
  }));
}
