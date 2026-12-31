// The verdicts the server keeps on a task's criteria, laid over what was read
// from its text. A server without them leaves the text as the only source.

import { queryOptions } from "@tanstack/react-query";
import type { CardCriteria, CriterionState } from "@multica/core/issues/proofs";
import type { IssueVerdict } from "@multica/core/types";

/**
 * Where the verdicts come from. To wire: replace by `issueVerdictsOptions` of
 * `@multica/core/factory/queries`, which has this shape.
 */
export const verdictsOptions = (wsId: string, issueId: string) =>
  queryOptions({
    queryKey: ["task-verdicts", wsId, issueId] as const,
    queryFn: async (): Promise<{ verdicts: IssueVerdict[]; supported: boolean }> => ({ verdicts: [], supported: false }),
    enabled: !!issueId,
    staleTime: Infinity,
  });

export type ServerVerdict = NonNullable<CriterionState["verdict"]> & {
  /** Absent for a verdict read from a comment, which only an agent writes. */
  byType?: "agent" | "member";
  note?: string;
};

const same = (value: string | null) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The server's verdict wins over the one of the text. `unknown` says nothing,
 * so the text keeps the word. A criterion only the server knows gets its line.
 */
export function withServerVerdicts(card: CardCriteria, verdicts: readonly IssueVerdict[]): CardCriteria {
  const known = verdicts.filter((v) => v.result === "pass" || v.result === "fail").sort((a, b) => a.position - b.position);
  if (known.length === 0) return card;
  const rows = [...card.rows];
  for (const found of known) {
    const name = same(found.criterion);
    if (!name) continue;
    const verdict: ServerVerdict = {
      value: found.result === "pass" ? "held" : "not_held",
      by: found.author_id,
      byType: found.author_type,
      note: found.note || undefined,
      commentId: "",
    };
    const at = rows.findIndex((row) => same(row.id) === name || same(row.text) === name);
    if (at >= 0) rows[at] = { ...rows[at]!, verdict };
    else rows.push({ id: String(rows.length + 1), text: found.criterion, proof: null, verdict });
  }
  return { ...card, rows };
}
