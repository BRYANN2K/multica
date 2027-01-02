// The verdicts the server keeps on a task's criteria, on the lines read from
// its text. A task without any leaves the text as the only source.

import { verdictsOf } from "@multica/core/issues/criteria-stand";
import type { CardCriteria, CriterionState } from "@multica/core/issues/proofs";
import type { IssueVerdict } from "@multica/core/types";

export type ServerVerdict = NonNullable<CriterionState["verdict"]> & {
  /** Absent for a verdict read from a comment, which only an agent writes. */
  byType?: "agent" | "member";
  note?: string;
};

function said(verdict: IssueVerdict | undefined): ServerVerdict | null {
  if (verdict?.result !== "pass" && verdict?.result !== "fail") return null;
  return {
    value: verdict.result === "pass" ? "held" : "not_held",
    by: verdict.author_id,
    byType: verdict.author_type,
    note: verdict.note || undefined,
    commentId: "",
  };
}

/**
 * The server's verdicts take the place of those of the text as soon as the task
 * has one: the two are never mixed. One being checked or unknown leaves its line
 * without a verdict. A criterion only the server knows gets its line.
 */
export function withServerVerdicts(card: CardCriteria, verdicts: readonly IssueVerdict[]): CardCriteria {
  if (verdicts.length === 0) return card;
  const { byRow, others } = verdictsOf(card.rows, verdicts);
  const rows: CriterionState[] = card.rows.map((row, at) => ({ ...row, verdict: said(byRow.get(at)) }));
  for (const verdict of others) rows.push({ id: String(rows.length + 1), text: verdict.criterion, proof: null, verdict: said(verdict) });
  return { ...card, rows, unread: card.unread.filter(({ what }) => what !== "verdict") };
}
