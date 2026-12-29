// The open issues of Linear and GitHub beside the tasks they became: whose they
// are, which project they are for, and what a task made from them says.

import type { Issue, IssuePriority, ProjectResource } from "@multica/core/types";
import { HIDDEN_SOURCE } from "@shared/fork-settings";
import type { ForkOpenTicket, ForkTicketState } from "@shared/fork-tickets";
import { storedTickets, ticketKey } from "../tickets/ticket-model";

export const PLACES = ["take", "others", "tracked", "all"] as const;
/** What a page of issues shows. */
export type Place = (typeof PLACES)[number];

/** What a list needs to know of a task. */
export type LinkedTask = Pick<Issue, "id" | "identifier" | "title" | "status" | "project_id" | "metadata" | "updated_at">;

export interface TrackerRow {
  key: string;
  ticket: ForkOpenTicket;
  projectId: string | null;
  tasks: LinkedTask[];
  place: Exclude<Place, "all">;
}

/** `owner/name` of a GitHub address, however it is written. */
export function repoOf(url: string): string | null {
  const [, repo] = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim()) ?? [];
  return repo ?? null;
}

/** The repositories the projects name, each with the project that named it first. */
export function reposOf(resources: readonly Pick<ProjectResource, "project_id" | "resource_type" | "resource_ref">[]): Map<string, string> {
  const repos = new Map<string, string>();
  for (const { project_id, resource_type, resource_ref } of resources) {
    if (resource_type !== "github_repo") continue;
    const url = (resource_ref as { url?: unknown }).url;
    const repo = typeof url === "string" ? repoOf(url) : null;
    if (repo && ![...repos.keys()].some((known) => known.toLowerCase() === repo.toLowerCase())) repos.set(repo, project_id);
  }
  return repos;
}

/** Where the linked tasks of each Linear team are: most of them name its project. */
export function projectsOfTeams(tasks: readonly LinkedTask[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const task of tasks) {
    if (!task.project_id) continue;
    for (const { provider, id } of storedTickets(task.metadata ?? {}).linked) {
      if (provider !== "linear") continue;
      const source = `linear:${id.slice(0, id.lastIndexOf("-"))}`;
      const of = counts.get(source) ?? new Map<string, number>();
      of.set(task.project_id, (of.get(task.project_id) ?? 0) + 1);
      counts.set(source, of);
    }
  }
  return new Map([...counts].map(([source, of]) => [source, [...of].sort((a, b) => b[1] - a[1])[0]![0]]));
}

export interface SourceProjects {
  workspaceId: string;
  /** What the person chose, by `<workspace>/<source>`. */
  chosen: Readonly<Record<string, string>>;
  /** What the app found, by source. */
  found: ReadonlyMap<string, string>;
}

export const sourceKey = (workspaceId: string, source: string) => `${workspaceId}/${source}`;

/** Null is no project; `hidden` is a source left out. */
export function projectOfSource(source: string, { workspaceId, chosen, found }: SourceProjects): string | null {
  const choice = chosen[sourceKey(workspaceId, source)];
  return (choice === undefined ? found.get(source) : choice) || null;
}

const STATE_ORDER: ForkTicketState["kind"][] = ["in_review", "in_progress", "todo", "backlog", "done", "cancelled"];
const PRIORITIES: IssuePriority[] = ["urgent", "high", "medium", "low", "none"];

const byWork = (a: TrackerRow, b: TrackerRow) =>
  STATE_ORDER.indexOf(a.ticket.state.kind) - STATE_ORDER.indexOf(b.ticket.state.kind) ||
  PRIORITIES.indexOf(a.ticket.priority ?? "none") - PRIORITIES.indexOf(b.ticket.priority ?? "none") ||
  b.ticket.updatedAt.localeCompare(a.ticket.updatedAt);

export function trackerRows(tickets: readonly ForkOpenTicket[], tasks: readonly LinkedTask[], projects: SourceProjects): TrackerRow[] {
  const tasksOf = new Map<string, LinkedTask[]>();
  for (const task of tasks) {
    for (const linked of storedTickets(task.metadata ?? {}).linked) {
      const key = ticketKey(linked).toLowerCase();
      const list = tasksOf.get(key);
      if (list) list.push(task);
      else tasksOf.set(key, [task]);
    }
  }
  return tickets
    .flatMap((ticket): TrackerRow[] => {
      const projectId = projectOfSource(ticket.source, projects);
      if (projectId === HIDDEN_SOURCE) return [];
      const linked = tasksOf.get(ticketKey(ticket).toLowerCase()) ?? [];
      return [
        {
          key: `${ticket.provider}:${ticket.id}`,
          ticket,
          projectId,
          tasks: linked,
          place: linked.length > 0 ? "tracked" : ticket.assignee && !ticket.mine ? "others" : "take",
        },
      ];
    })
    .sort(byWork);
}

export interface TrackerGroup {
  key: string;
  rows: TrackerRow[];
}

/** Under each person when it is about people, else under each project, `order` first. */
export function groupRows(rows: readonly TrackerRow[], by: "person" | "project", order: readonly string[]): TrackerGroup[] {
  const groups = Map.groupBy(rows, (row) => (by === "person" ? (row.ticket.assignee?.name ?? "") : (row.projectId ?? "")));
  // Without a name comes last.
  const rank = (key: string) => (key === "" ? Infinity : by === "project" && order.includes(key) ? order.indexOf(key) : order.length);
  return [...groups]
    .map(([key, list]) => ({ key, rows: list }))
    .sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
}

/** How many rows are at each point, most advanced first. */
export function countStates(rows: readonly TrackerRow[]): [ForkTicketState["kind"], number][] {
  return STATE_ORDER.flatMap((kind) => {
    const count = rows.filter((row) => row.ticket.state.kind === kind).length;
    return count > 0 ? [[kind, count] as [ForkTicketState["kind"], number]] : [];
  });
}

/** Short enough for a line: the repository is already named by the group. */
export const shortId = ({ provider, id }: Pick<ForkOpenTicket, "provider" | "id">) =>
  provider === "github" ? id.slice(id.indexOf("#")) : id;

export const highestPriority = (tickets: readonly ForkOpenTicket[]): IssuePriority =>
  PRIORITIES.find((level) => tickets.some(({ priority }) => priority === level)) ?? "none";

/**
 * The text of a ticket, as a quote. Anyone can write one, so each line stays
 * marked as somebody else's, and a mention in it calls no agent.
 */
export function quoted(text: string): string {
  return text
    .trim()
    .replaceAll(/\r\n?/g, "\n")
    .replaceAll(/\]\(\s*<?mention:\/\/[^)]*\)/gi, "]")
    .replaceAll(/mention:\/\//gi, "mention: ")
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
}

/** What a task made from these tickets says. `note` tells the agents whose words the quotes are. */
export function taskText(tickets: readonly ForkOpenTicket[], note: string): string {
  const parts = tickets.map((ticket) => {
    const title = `[${ticket.id}](${ticket.url}) ${ticket.title.replaceAll(/[\r\n]+/g, " ").replaceAll(/mention:\/\//gi, "")}`;
    const text = ticket.description.trim() ? `\n\n${quoted(ticket.description)}` : "";
    return `${tickets.length > 1 ? "## " : ""}${title}${text}`;
  });
  return [...parts, note].join("\n\n");
}

/** The rows after `key` first, so making a task goes on to the next one. */
export function nextKey(rows: readonly TrackerRow[], gone: ReadonlySet<string>, key: string | null): string | null {
  const at = rows.findIndex((row) => row.key === key);
  const left = (row: TrackerRow) => !gone.has(row.key);
  return (rows.slice(at + 1).find(left) ?? rows.slice(0, Math.max(at, 0)).findLast(left))?.key ?? null;
}

