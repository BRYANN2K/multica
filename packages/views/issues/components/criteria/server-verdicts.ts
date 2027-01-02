// The verdicts the server keeps on a task's criteria, on the lines read from
// its text. A task without any leaves the text as the only source.

import { isJudged, isServerSource, verdictsOf } from "@multica/core/issues/criteria-stand";
import type { CardCriteria, CriterionState } from "@multica/core/issues/proofs";
import type { IssueVerdict } from "@multica/core/types";

export type ServerVerdict = NonNullable<CriterionState["verdict"]> & {
  /** Absent for a verdict read from a comment, which only an agent writes. */
  byType?: "agent" | "member";
  note?: string;
};

function said(verdict: IssueVerdict | undefined): ServerVerdict | null {
  if (!isJudged(verdict)) return null;
  return {
    value: verdict.result === "pass" ? "held" : "not_held",
    by: verdict.author_id,
    byType: verdict.author_type,
    note: verdict.note || undefined,
    commentId: "",
  };
}

/**
 * The same reading as `readCriteriaStand`, line by line. Once an agent recorded
 * a verdict on the server, its verdicts take the place of those of the text, and
 * one being checked or unknown leaves its line without any. Before that, a
 * person's pass or fail only replaces the verdict of its own line. A criterion
 * only the server knows gets its line.
 */
export function withServerVerdicts(card: CardCriteria, verdicts: readonly IssueVerdict[]): CardCriteria {
  const fromServer = isServerSource(verdicts);
  const { byRow, others } = verdictsOf(card.rows, verdicts);
  const named = fromServer ? others : others.filter(isJudged);
  if (!fromServer && named.length === 0 && ![...byRow.values()].some(isJudged)) return card;
  const rows: CriterionState[] = card.rows.map((row, at) => ({ ...row, verdict: said(byRow.get(at)) ?? (fromServer ? null : row.verdict) }));
  for (const verdict of named) rows.push({ id: String(rows.length + 1), text: verdict.criterion, proof: null, verdict: said(verdict) });
  return { ...card, rows, unread: fromServer ? card.unread.filter(({ what }) => what !== "verdict") : card.unread };
}
