/**
 * What the labels of a tracker's issue say it is: a starting point of one of
 * the project's studios. Only the workflow's own words are compared, and
 * nothing is worked out from the text of the issue.
 */

import type { StartingPoint } from "../types";
import type { Studio } from "./tracks";

export interface TicketKind {
  studio: Studio;
  point: StartingPoint;
}

const plain = (text: string) => text.normalize("NFKC").trim().toLocaleLowerCase();

export function ticketKind(studios: readonly Studio[], labels: readonly string[]): TicketKind | null {
  const said = new Set(labels.map(plain).filter(Boolean));
  const find = (means: (point: StartingPoint) => readonly string[]) => {
    for (const studio of studios) {
      const point = studio.workflow.starting_points?.find((p) => means(p).some((label) => said.has(plain(label))));
      if (point) return { studio, point };
    }
    return null;
  };
  // What a workflow says of labels comes before a name that happens to match.
  return find((p) => p.labels ?? []) ?? find((p) => (p.labels?.length ? [] : [p.name]));
}
