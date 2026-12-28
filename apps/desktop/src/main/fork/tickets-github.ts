// GitHub issues, as whoever is signed in to the `gh` command on this machine.

import type { ForkTicket, ForkTicketChoices, ForkTicketPatch, ForkTicketState } from "../../shared/fork-tickets";

const API = "https://api.github.com";
const TIMEOUT_MS = 15_000;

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

const toTicket = (id: string, issue: GitHubIssue): ForkTicket => ({
  provider: "github",
  id,
  url: issue.html_url,
  title: issue.title,
  description: issue.body ?? "",
  state: issue.state === "open" ? OPEN : issue.state_reason === "not_planned" ? DROPPED : DONE,
  assignee: issue.assignee && { id: issue.assignee.login, name: issue.assignee.login },
  priority: null,
});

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
