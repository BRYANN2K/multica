import type { PlanCard } from "@multica/core/projects/plan";
import type { Project } from "@multica/core/types";

export type SideFilter = "all" | "working" | "waiting";
export const SIDE_FILTERS: readonly SideFilter[] = ["all", "working", "waiting"];

/** The mark before a task. */
export type SideState = "waiting" | "working" | "nobody" | "blocked" | "queued" | "backlog";

export function sideState(card: PlanCard): SideState {
  switch (card.group) {
    case "you":
      return "waiting";
    case "running":
      return "working";
    case "no_spec":
      return "backlog";
    default:
      return card.group;
  }
}

/** An agent is running on it, whoever the card waits for. */
export const isWorking = (card: PlanCard) => card.owner.kind === "agent" && card.owner.started;

export function sideCounts(cards: readonly PlanCard[]): Record<SideFilter, number> {
  return {
    all: cards.length,
    working: cards.filter(isWorking).length,
    waiting: cards.filter((card) => card.ask !== null).length,
  };
}

/** Who the picture of a task shows: who runs it, else who holds its step or it. */
export function whoWorks(card: PlanCard): { type: "agent" | "member" | "squad"; id: string } | null {
  if (card.owner.kind === "agent") return { type: "agent", id: card.owner.agentId };
  const handler = card.step?.handler;
  const held = handler?.type;
  if (handler?.id && (held === "agent" || held === "member" || held === "squad")) return { type: held, id: handler.id };
  const { assignee_type: type, assignee_id: id } = card.issue;
  return type && id ? { type, id } : null;
}

export interface SideTaskRow {
  kind: "task";
  key: string;
  card: PlanCard;
  projectKey: string;
}

export interface SideProjectRow {
  kind: "project";
  key: string;
  /** Null for the tasks of no project. */
  project: Project | null;
  working: number;
  folded: boolean;
}

/** The main discussion of a project, first under it. */
export interface SideChatRow {
  kind: "chat";
  key: string;
  sessionId: string;
  projectKey: string;
}

export type SideRow = SideProjectRow | SideTaskRow | SideChatRow;

export const NO_PROJECT = "none";

/** Waiting for the person first, then at work, then by number. */
const rank = (card: PlanCard) => (card.ask !== null ? 0 : isWorking(card) ? 1 : 2);

/**
 * Projects with their open tasks, in the order the projects come in, so that a
 * task changing state never moves a project.
 */
export function sideRows(
  cards: readonly PlanCard[],
  projects: readonly Project[],
  filter: SideFilter,
  folded: Readonly<Record<string, true>>,
  chats: ReadonlyMap<string, string> = new Map(),
): SideRow[] {
  const known = new Set(projects.map((project) => project.id));
  const byProject = new Map<string, PlanCard[]>();
  for (const card of cards) {
    if (filter === "working" && !isWorking(card)) continue;
    if (filter === "waiting" && card.ask === null) continue;
    const id = card.issue.project_id;
    const key = id && known.has(id) ? id : NO_PROJECT;
    const list = byProject.get(key);
    if (list) list.push(card);
    else byProject.set(key, [card]);
  }
  const rows: SideRow[] = [];
  for (const project of [...projects, null]) {
    const key = project?.id ?? NO_PROJECT;
    // A project with nothing open is still a project of the list.
    const list = byProject.get(key) ?? (filter === "all" && project ? [] : undefined);
    if (!list) continue;
    const isFolded = !!folded[key];
    rows.push({ kind: "project", key, project, working: list.filter(isWorking).length, folded: isFolded });
    if (isFolded) continue;
    const chat = filter === "all" ? chats.get(key) : undefined;
    if (chat) rows.push({ kind: "chat", key: `chat:${key}`, sessionId: chat, projectKey: key });
    list.sort((a, b) => rank(a) - rank(b) || a.issue.number - b.issue.number);
    for (const card of list) rows.push({ kind: "task", key: card.issue.id, card, projectKey: key });
  }
  return rows;
}
