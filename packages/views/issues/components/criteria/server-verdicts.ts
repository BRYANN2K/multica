// The verdicts the server keeps on a task's criteria, laid over what was read
// from its text. A server without them leaves the text as the only source.

import type { CardCriteria, CriterionState } from "@multica/core/issues/proofs";
import type { IssueVerdict } from "@multica/core/types";

export type ServerVerdict = NonNullable<CriterionState["verdict"]> & {
  /** Absent for a verdict read from a comment, which only an agent writes. */
  byType?: "agent" | "member";
  note?: string;
};

const same = (value: string | null) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** The line a server verdict is about, known by its number or its words. */
export const rowOf = (rows: readonly CriterionState[], criterion: string) => {
  const name = same(criterion);
  return name ? rows.findIndex((row) => same(row.id) === name || same(row.text) === name) : -1;
};

/**
 * The server's verdict wins over the one of the text. `unknown` says nothing,
 * so the text keeps the word. A criterion only the server knows gets its line.
 */
export function withServerVerdicts(card: CardCriteria, verdicts: readonly IssueVerdict[]): CardCriteria {
  const known = verdicts.filter((v) => v.result === "pass" || v.result === "fail").sort((a, b) => a.position - b.position);
  if (known.length === 0) return card;
  const rows = [...card.rows];
  for (const found of known) {
    if (!same(found.criterion)) continue;
    const verdict: ServerVerdict = {
      value: found.result === "pass" ? "held" : "not_held",
      by: found.author_id,
      byType: found.author_type,
      note: found.note || undefined,
      commentId: "",
    };
    const at = rowOf(rows, found.criterion);
    if (at >= 0) rows[at] = { ...rows[at]!, verdict };
    else rows.push({ id: String(rows.length + 1), text: found.criterion, proof: null, verdict });
  }
  return { ...card, rows };
}
