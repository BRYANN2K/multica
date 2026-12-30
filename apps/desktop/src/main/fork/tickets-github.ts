// GitHub issues, as whoever is signed in to the `gh` command on this machine.

import type { ForkOpenTicket, ForkTicket, ForkTicketChoices, ForkTicketPatch, ForkTicketState } from "../../shared/fork-tickets";

const API = "https://api.github.com";
const TIMEOUT_MS = 15_000;

const PAGE = 100;
/** Stops a list that never ends. */
const MAX_PAGES = 5;
/** Issues only: pull requests are not in this list, and neither is what a fork was made from. */
const OPEN_ISSUES = `hasIssuesEnabled issues(states: OPEN, first: ${PAGE}, after: $AFTER, orderBy: { field: UPDATED_AT, direction: DESC }) {
  nodes {
    number title body url updatedAt author { login }
    assignees(first: 10) { nodes { login } }
    labels(first: 5) { nodes { name } }
    closedByPullRequestsReferences(first: 5) { nodes { number url isDraft state repository { nameWithOwner } } }
  }
  pageInfo { hasNextPage endCursor }
}`;

interface GitHubOpenIssue {
  number: number;
  title: string;
  body: string;
  url: string;
  updatedAt: string;
  author: { login: string } | null;
  assignees: { nodes: { login: string }[] };
  labels: { nodes: { name: string }[] } | null;
  closedByPullRequestsReferences: {
    nodes: { number: number; url: string; isDraft: boolean; state: string; repository: { nameWithOwner: string } }[];
  } | null;
}

interface GitHubOpenRepo {
  hasIssuesEnabled: boolean;
  issues: { nodes: GitHubOpenIssue[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
}

const OPEN: ForkTicketState = { id: "open", name: "Open", kind: "todo" };
const DONE: ForkTicketState = { id: "completed", name: "Closed", kind: "done" };
const DROPPED: ForkTicketState = { id: "not_planned", name: "Not planned", kind: "cancelled" };

interface GitHubIssue {
  html_url: string;
  title: string;
  body: string | null;
  state: string;
  state_reason: string | null;
  assignee: { login: string } | null;
}

function pathOf(id: string): { repo: string; issue: string } {
  const match = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(id);
  if (!match) throw new Error(`${id} is not a GitHub issue`);
  return { repo: `/repos/${match[1]}`, issue: `/repos/${match[1]}/issues/${match[2]}` };
}

const toTicket = (id: string, issue: GitHubIssue): ForkTicket & { provider: "github" } => ({
  provider: "github",
  id,
  url: issue.html_url,
  title: issue.title,
  description: issue.body ?? "",
  state: issue.state === "open" ? OPEN : issue.state_reason === "not_planned" ? DROPPED : DONE,
  assignee: issue.assignee && { id: issue.assignee.login, name: issue.assignee.login },
  priority: null,
});

function toOpenTicket(repo: string, issue: GitHubOpenIssue, login: string): ForkOpenTicket {
  const people = issue.assignees.nodes;
  const assignee = people.find((person) => person.login === login) ?? people[0] ?? null;
  const pulls = (issue.closedByPullRequestsReferences?.nodes ?? []).filter(({ state }) => state === "OPEN");
  return {
    provider: "github",
    id: `${repo}#${issue.number}`,
    url: issue.url,
    title: issue.title,
    description: issue.body,
    // GitHub says no more than "open": its pull request tells how far it is.
    state: pulls.length === 0 ? OPEN : { ...OPEN, kind: pulls.some(({ isDraft }) => !isDraft) ? "in_review" : "in_progress" },
    assignee: assignee && { id: assignee.login, name: assignee.login },
    priority: null,
    source: `github:${repo}`,
    mine: assignee?.login === login,
    author: issue.author?.login ?? "",
    updatedAt: issue.updatedAt,
    labels: issue.labels?.nodes.map(({ name }) => name) ?? [],
    pulls: pulls.map(({ number, url, isDraft, repository }) => ({ id: `${repository.nameWithOwner}#${number}`, url, draft: isDraft })),
  };
}

export class GitHub {
  constructor(private readonly token: string) {}

  private async ask<T>(path: string, method = "GET", body?: object): Promise<T | null> {
    const response = await fetch(API + path, {
      method,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${this.token}` },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 410) return null;
    const answer = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
    if (!response.ok) throw new Error(`GitHub: ${answer?.message ?? response.status}`);
    return answer;
  }

  async account(): Promise<{ name: string } | null> {
    const user = await this.ask<{ login: string }>("/user");
    return user && { name: user.login };
  }

  /** Every open issue of these repositories, and of no other. */
  async open(login: string, repos: string[]): Promise<{ tickets: ForkOpenTicket[]; unread: string[]; cut: string[] }> {
    const tickets: ForkOpenTicket[] = [];
    const unread: string[] = [];
    let left = repos.flatMap((repo) => {
      const [owner, name] = repo.split("/");
      return owner && name ? [{ repo, owner, name, after: null as string | null }] : [];
    });
    for (let page = 0; page < MAX_PAGES && left.length > 0; page++) {
      const variables = Object.fromEntries(left.flatMap(({ owner, name, after }, at) => [[`o${at}`, owner], [`n${at}`, name], [`a${at}`, after]]));
      const query = `query (${left.map((_, at) => `$o${at}: String!, $n${at}: String!, $a${at}: String`).join(", ")}) {
        ${left.map((_, at) => `r${at}: repository(owner: $o${at}, name: $n${at}, followRenames: true) { ${OPEN_ISSUES.replace("$AFTER", `$a${at}`)} }`).join("\n")}
      }`;
      const answer = await this.ask<{ data?: Record<string, GitHubOpenRepo | null>; errors?: { message: string }[] }>("/graphql", "POST", { query, variables });
      if (!answer?.data) throw new Error(`GitHub: ${answer?.errors?.[0]?.message ?? "no answer"}`);
      const next: typeof left = [];
      for (const [at, from] of left.entries()) {
        const found = answer.data[`r${at}`];
        if (!found) {
          unread.push(from.repo);
          continue;
        }
        if (!found.hasIssuesEnabled) continue;
        for (const issue of found.issues.nodes) tickets.push(toOpenTicket(from.repo, issue, login));
        const { hasNextPage, endCursor } = found.issues.pageInfo;
        if (hasNextPage && endCursor) next.push({ ...from, after: endCursor });
      }
      left = next;
    }
    return { tickets, unread, cut: left.map(({ repo }) => `github:${repo}`) };
  }

  async read(ids: string[]): Promise<ForkTicket[]> {
    const found = await Promise.all(
      ids.map(async (id) => {
        const issue = await this.ask<GitHubIssue>(pathOf(id).issue);
        return issue ? [toTicket(id, issue)] : [];
      }),
    );
    return found.flat();
  }

  async choices(id: string): Promise<ForkTicketChoices> {
    // Only those who can write to the repository may list them.
    const people = await this.ask<{ login: string }[]>(`${pathOf(id).repo}/assignees?per_page=100`).catch(() => null);
    return { states: [OPEN, DONE, DROPPED], people: (people ?? []).map(({ login }) => ({ id: login, name: login })) };
  }

  async update(id: string, { title, stateId, assigneeId }: ForkTicketPatch): Promise<ForkTicket> {
    const issue = await this.ask<GitHubIssue>(pathOf(id).issue, "PATCH", {
      title,
      ...(stateId === "open" ? { state: "open" } : stateId ? { state: "closed", state_reason: stateId } : {}),
      ...(assigneeId === undefined ? {} : { assignees: assigneeId ? [assigneeId] : [] }),
    });
    if (!issue) throw new Error("GitHub does not let you change this issue");
    return toTicket(id, issue);
  }

  async comment(id: string, body: string): Promise<void> {
    if (!(await this.ask(`${pathOf(id).issue}/comments`, "POST", { body }))) {
      throw new Error("GitHub does not let you comment on this issue");
    }
  }
}
