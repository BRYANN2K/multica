// The checks that failed on a commit: why, and one more try.

import type { ForkFailedCheck } from "../../shared/fork-pull-checks";

const API = "https://api.github.com";
const TIMEOUT_MS = 20_000;
/** A log is read from its end: what comes before is dropped as it arrives. */
const KEPT_CHARS = 200_000;

const REPO = /^[\w.-]+\/[\w.-]+$/;
const SHA = /^[0-9a-f]{40}$/i;
const FAILED = new Set(["failure", "timed_out", "startup_failure", "action_required", "cancelled"]);

interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string | null;
  details_url: string | null;
  output?: { summary: string | null; text: string | null };
  app: { id: number; slug?: string } | null;
}

const isActions = (run: CheckRun) => run.app?.slug === "github-actions";

/** A check started again counts once, by its last run. */
export function failedChecks(runs: CheckRun[]): CheckRun[] {
  const last = new Map<string, CheckRun>();
  for (const run of runs) {
    const key = `${run.app?.id ?? ""} ${run.name}`;
    if ((last.get(key)?.id ?? -1) < run.id) last.set(key, run);
  }
  return [...last.values()].filter(({ status, conclusion }) => status === "completed" && FAILED.has(conclusion ?? ""));
}

// eslint-disable-next-line no-control-regex
const COLORS = /\u001b\[[0-9;]*m/g;
const STAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
const ERROR = /^##\[error\]/;

/** The lines that say why: those before the last error, not the cleaning after it. */
export function logTail(log: string, lines: number): string {
  const all = log
    .split(/\r?\n/)
    .map((line) => line.replace(STAMP, "").replace(COLORS, "").trimEnd())
    .filter((line) => !/^##\[(?:end)?group\]/.test(line));
  const error = all.findLastIndex((line) => ERROR.test(line));
  return all
    .slice(0, error < 0 ? undefined : error + 1)
    .filter((line, at, kept) => line !== "" || (at > 0 && kept[at - 1] !== ""))
    .map((line) => line.replace(ERROR, ""))
    .slice(-lines)
    .join("\n")
    .trim();
}

export class PullChecks {
  constructor(
    private readonly token: () => Promise<string>,
    private readonly request: typeof fetch = fetch,
  ) {}

  private async call(path: string, method = "GET"): Promise<Response> {
    const response = await this.request(API + path, {
      method,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${await this.token()}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return response;
    const answer = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(answer?.message ?? `GitHub answered ${response.status}`);
  }

  private async runsOf(repo: string, sha: string): Promise<CheckRun[]> {
    if (!REPO.test(repo) || !SHA.test(sha)) throw new Error("Not a commit of a repository");
    const runs: CheckRun[] = [];
    for (let page = 1; ; page++) {
      const response = await this.call(`/repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`);
      const { check_runs, total_count } = (await response.json()) as { total_count: number; check_runs: CheckRun[] };
      runs.push(...check_runs);
      if (check_runs.length === 0 || runs.length >= total_count) return failedChecks(runs);
    }
  }

  private async logOf(repo: string, run: CheckRun, lines: number): Promise<string> {
    // Only GitHub Actions gives its log. Any other app says what it wants to.
    if (!isActions(run)) return logTail(run.output?.text || run.output?.summary || "", lines);
    try {
      const response = await this.call(`/repos/${repo}/actions/jobs/${run.id}/logs`);
      return logTail(await endOf(response), lines);
    } catch {
      return "";
    }
  }

  async failed(repo: string, sha: string, lines: number): Promise<ForkFailedCheck[]> {
    const runs = await this.runsOf(repo, sha);
    return Promise.all(
      runs.map(async (run) => ({
        name: run.name,
        url: run.html_url ?? run.details_url ?? `https://github.com/${repo}/commit/${sha}/checks`,
        log: await this.logOf(repo, run, lines),
      })),
    );
  }

  async rerun(repo: string, sha: string): Promise<void> {
    const runs = await this.runsOf(repo, sha);
    const workflows = new Set(
      runs.filter(isActions).flatMap(({ html_url }) => /\/actions\/runs\/(\d+)/.exec(html_url ?? "")?.[1] ?? []),
    );
    const others = runs.filter((run) => !isActions(run));
    if (workflows.size + others.length === 0) throw new Error("Nothing failed on this commit any more");
    await Promise.all([
      ...[...workflows].map((id) => this.call(`/repos/${repo}/actions/runs/${id}/rerun-failed-jobs`, "POST")),
      ...others.map(({ id }) => this.call(`/repos/${repo}/check-runs/${id}/rerequest`, "POST")),
    ]);
  }
}

async function endOf(response: Response): Promise<string> {
  if (!response.body) return (await response.text()).slice(-KEPT_CHARS);
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    text = (text + decoder.decode(chunk, { stream: true })).slice(-KEPT_CHARS);
  }
  return text;
}
