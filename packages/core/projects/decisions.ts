// A decision is a card with a label, which blocks the cards that need it. A
// member answers it once, and it is closed.

import { choicesIn } from "../issues/choices";
import type { Issue, IssueStatusEntry, IssueWorkflow } from "../types";
import { openBlockers } from "./owner";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const isDecision = (issue: Pick<Issue, "labels">, label: string): boolean => !!issue.labels?.some(({ name }) => same(name, label));

/** The choices of a decision: the list under their title. Empty when it lists none. */
export function decisionChoices(description: string, words: string): string[] {
  const section = choicesIn(description, words) ?? "";
  return section.split("\n").flatMap((line) => /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line)?.[1]?.trim() ?? []);
}

export interface Held {
  /** Nothing else holds these. */
  freed: Issue[];
  /** Another card holds these too. */
  others: Issue[];
}

/** The open cards a card holds. */
export function heldBy(issueId: string, issues: readonly Issue[]): Held {
  const held = issues.filter((issue) => openBlockers(issue).some((b) => b.id === issueId));
  return {
    freed: held.filter((issue) => openBlockers(issue).length === 1),
    others: held.filter((issue) => openBlockers(issue).length > 1),
  };
}

/** Where a card goes when it is over: the end of its workflow, else the first status that means done. */
export function doneStatus(
  workflow: IssueWorkflow | null,
  { categoryOf, inCategory }: { categoryOf: (key: string) => string; inCategory: (category: "done") => readonly Pick<IssueStatusEntry, "key">[] },
): string | null {
  return workflow?.steps.find((s) => categoryOf(s.status_key) === "done")?.status_key ?? inCategory("done")[0]?.key ?? null;
}
