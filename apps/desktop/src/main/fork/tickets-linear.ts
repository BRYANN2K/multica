// Linear, through its public API and a personal key.

import {
  FORK_TICKET_PRIORITIES,
  type ForkOpenTicket,
  type ForkTicket,
  type ForkTicketChoices,
  type ForkTicketPatch,
  type ForkTicketState,
} from "../../shared/fork-tickets";

const API = "https://api.linear.app/graphql";
const TIMEOUT_MS = 15_000;
/** Linear counts the cost of a request by its page, and refuses a large one. */
const PAGE = 100;
/** Stops a list that never ends. */
const MAX_PAGES = 5;
const TICKET = "id identifier title description url priority state { id name type } assignee { id displayName }";

interface LinearState {
  id: string;
  name: string;
  type: string;
}

interface LinearOpenIssue extends LinearIssue {
  updatedAt: string;
  team: { key: string };
  creator: { displayName: string } | null;
  labels: { nodes: { name: string }[] };
  attachments: { nodes: { url: string; metadata?: { draft?: boolean; status?: string } | null }[] };
}

interface LinearIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  url: string;
  priority: number;
  state: LinearState;
  assignee: { id: string; displayName: string } | null;
}

const KINDS: Record<string, ForkTicketState["kind"]> = {
  triage: "backlog",
  backlog: "backlog",
  unstarted: "todo",
  started: "in_progress",
  completed: "done",
  canceled: "cancelled",
  duplicate: "cancelled",
};

/** Linear has one kind for all that is under way; a review reads by its name. */
const toState = ({ id, name, type }: LinearState): ForkTicketState => ({
  id,
  name,
  kind: type === "started" && /review/i.test(name) ? "in_review" : (KINDS[type] ?? "todo"),
});

const toTicket = (issue: LinearIssue): ForkTicket & { provider: "linear" } => ({
  provider: "linear",
  id: issue.identifier,
  url: issue.url,
  title: issue.title,
  description: issue.description ?? "",
  state: toState(issue.state),
  assignee: issue.assignee && { id: issue.assignee.id, name: issue.assignee.displayName },
  priority: FORK_TICKET_PRIORITIES[issue.priority] ?? "none",
});

export class Linear {
  constructor(private readonly key: string) {}

  private async ask<T>(query: string, variables: object = {}): Promise<T> {
    const response = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: this.key },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 401) throw new Error("Linear refused the key");
    const answer = (await response.json().catch(() => null)) as {
      data?: T;
      errors?: { message: string; extensions?: { userPresentableMessage?: string; code?: string } }[];
    } | null;
    const error = answer?.errors?.[0];
    if (error?.extensions?.code === "AUTHENTICATION_ERROR") throw new Error("Linear refused the key");
    if (error) throw new Error(error.extensions?.userPresentableMessage || error.message);
    if (!answer?.data) throw new Error(`Linear answered ${response.status}`);
    return answer.data;
  }

  async account(): Promise<{ id: string; name: string; teams: string[] }> {
    const { viewer, teams } = await this.ask<{ viewer: { id: string; displayName: string }; teams: { nodes: { key: string }[] } }>(
      "query { viewer { id displayName } teams(first: 250) { nodes { key } } }",
    );
    return { id: viewer.id, name: viewer.displayName, teams: teams.nodes.map(({ key }) => key) };
  }

  /** Every ticket nobody finished, in the teams this person sees. */
  async open(viewerId: string, hiddenTeams: string[]): Promise<{ tickets: ForkOpenTicket[]; cut: string[] }> {
    const filter = {
      state: { type: { nin: ["completed", "canceled", "duplicate"] } },
      ...(hiddenTeams.length > 0 ? { team: { key: { nin: hiddenTeams } } } : {}),
    };
    const found: LinearOpenIssue[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { issues }: { issues: { nodes: LinearOpenIssue[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } =
        await this.ask(
          `query ($filter: IssueFilter, $after: String) { issues(filter: $filter, first: ${PAGE}, after: $after, orderBy: updatedAt) {
            nodes { ${TICKET} updatedAt team { key } creator { displayName } labels(first: 5) { nodes { name } } attachments(first: 5) { nodes { url metadata } } }
            pageInfo { hasNextPage endCursor }
          } }`,
          { filter, after },
        );
      found.push(...issues.nodes);
      after = issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : null;
      if (!after) break;
    }
    return {
      tickets: found.map((issue) => ({
        ...toTicket(issue),
        source: `linear:${issue.team.key}`,
        mine: issue.assignee?.id === viewerId,
        author: issue.creator?.displayName ?? "",
        updatedAt: issue.updatedAt,
        labels: issue.labels.nodes.map(({ name }) => name),
        pulls: issue.attachments.nodes.flatMap(({ url, metadata }) => {
          const [, repo, number] = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url) ?? [];
          const over = metadata?.status === "merged" || metadata?.status === "closed";
          return repo && !over ? [{ id: `${repo}#${number}`, url, draft: metadata?.draft === true || metadata?.status === "draft" }] : [];
        }),
      })),
      cut: after ? [...new Set(found.map((issue) => `linear:${issue.team.key}`))] : [],
    };
  }

  /** The tickets that exist among these. */
  async read(ids: string[]): Promise<ForkTicket[]> {
    const byTeam = Map.groupBy(ids, (id) => id.slice(0, id.lastIndexOf("-")));
    if (byTeam.size === 0) return [];
    const filter = {
      or: [...byTeam].map(([team, list]) => ({
        team: { key: { eq: team } },
        number: { in: list.map((id) => Number(id.slice(id.lastIndexOf("-") + 1))) },
      })),
    };
    const { issues } = await this.ask<{ issues: { nodes: LinearIssue[] } }>(
      `query ($filter: IssueFilter) { issues(filter: $filter, first: 100, includeArchived: true) { nodes { ${TICKET} } } }`,
      { filter },
    );
    return issues.nodes.map(toTicket);
  }

  async choices(id: string): Promise<ForkTicketChoices> {
    const { issue } = await this.ask<{
      issue: {
        team: {
          states: { nodes: (LinearState & { position: number })[] };
          members: { nodes: { id: string; displayName: string }[] };
        };
      };
    }>(
      `query ($id: String!) { issue(id: $id) { team {
        states(first: 100) { nodes { id name type position } }
        members(first: 100) { nodes { id displayName } }
      } } }`,
      { id },
    );
    const order = Object.keys(KINDS);
    return {
      states: issue.team.states.nodes
        .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.position - b.position)
        .map(toState),
      people: issue.team.members.nodes.map((person) => ({ id: person.id, name: person.displayName })),
    };
  }

  async update(id: string, { title, stateId, assigneeId, priority }: ForkTicketPatch): Promise<ForkTicket> {
    const input = {
      title,
      stateId,
      assigneeId,
      priority: priority && FORK_TICKET_PRIORITIES.indexOf(priority),
    };
    const { issueUpdate } = await this.ask<{ issueUpdate: { issue: LinearIssue } }>(
      `mutation ($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { issue { ${TICKET} } } }`,
      { id, input },
    );
    return toTicket(issueUpdate.issue);
  }

  async comment(id: string, body: string): Promise<void> {
    await this.ask("mutation ($input: CommentCreateInput!) { commentCreate(input: $input) { success } }", {
      input: { issueId: id, body },
    });
  }

  async search(term: string): Promise<ForkTicket[]> {
    const { searchIssues } = await this.ask<{ searchIssues: { nodes: LinearIssue[] } }>(
      `query ($term: String!) { searchIssues(term: $term, first: 8) { nodes { ${TICKET} } } }`,
      { term },
    );
    return searchIssues.nodes.map(toTicket);
  }
}
