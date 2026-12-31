import type { PlanCard } from "@multica/core/projects/plan";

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

export const NO_PROJECT = "none";

export const projectKeyOf = (card: PlanCard, known: ReadonlySet<string>): string => {
  const id = card.issue.project_id;
  return id && known.has(id) ? id : NO_PROJECT;
};

/**
 * Under each project, at most `limit` tasks that wait for the person and, with
 * `running`, those that run: the ones that wait first, then by number.
 */
export function pickTasks(
  cards: readonly PlanCard[],
  known: ReadonlySet<string>,
  { limit, running }: { limit: number; running: boolean },
): Map<string, string[]> {
  const byProject = new Map<string, PlanCard[]>();
  for (const card of cards) {
    if (card.ask === null && !(running && isWorking(card))) continue;
    const key = projectKeyOf(card, known);
    const list = byProject.get(key);
    if (list) list.push(card);
    else byProject.set(key, [card]);
  }
  const rank = (card: PlanCard) => (card.ask !== null ? 0 : 1);
  return new Map(
    [...byProject].map(([key, list]) => [
      key,
      list
        .sort((a, b) => rank(a) - rank(b) || a.issue.number - b.issue.number)
        .slice(0, limit)
        .map((card) => card.issue.id),
    ]),
  );
}
