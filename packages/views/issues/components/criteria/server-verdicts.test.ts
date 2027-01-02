// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { IssueVerdict } from "@multica/core/types";
import { withServerVerdicts } from "./server-verdicts";

const verdict = (criterion: string, result: IssueVerdict["result"], position = 1): IssueVerdict => ({
  id: `v${position}`, issue_id: "i", criterion, position, result, note: "", status_key: "check",
  author_type: "agent", author_id: "a", failures: 0, updated_at: "2026-01-01T00:00:00Z",
});

const card = {
  rows: [
    { id: "AC-1", text: "The cart is kept  30 days", proof: null, verdict: { value: "held" as const, commentId: "c", by: "q" } },
    { id: "AC-2", text: "The date is shown", proof: null, verdict: null },
  ],
  unread: [],
  provedAt: null,
};

describe("withServerVerdicts", () => {
  it("leaves the text alone when the task has none", () => {
    expect(withServerVerdicts(card, [])).toBe(card);
  });

  it("never mixes the two: one verdict, even unknown, and the tables no longer speak", () => {
    const unread = [{ commentId: "c", what: "verdict" as const }, { commentId: "d", what: "proof" as const }];
    const { rows, unread: left } = withServerVerdicts({ ...card, unread }, [verdict("AC-2", "unknown")]);
    expect(rows.map((row) => row.verdict)).toEqual([null, null]);
    expect(left).toEqual([unread[1]]);
  });

  it("changes only the line a person judged while no agent recorded one", () => {
    const own = (criterion: string, result: IssueVerdict["result"]) => ({ ...verdict(criterion, result), author_type: "member" as const });
    const unread = [{ commentId: "c", what: "verdict" as const }];
    const { rows, unread: left } = withServerVerdicts({ ...card, unread }, [own("AC-2", "pass")]);
    expect(rows.map((row) => row.verdict)).toEqual([card.rows[0]!.verdict, expect.objectContaining({ value: "held", byType: "member" })]);
    expect(left).toEqual(unread);
    expect(withServerVerdicts(card, [own("AC-1", "fail")]).rows[0]!.verdict?.value).toBe("not_held");
    // Taken back: the table's own verdict again.
    expect(withServerVerdicts(card, [own("AC-1", "unknown")])).toBe(card);
  });

  it("wins over the text, matched by sentence or by name", () => {
    const { rows } = withServerVerdicts(card, [verdict("the cart is kept 30 days", "fail"), verdict("AC-2", "pass", 2)]);
    expect(rows.map((row) => row.verdict?.value)).toEqual(["not_held", "held"]);
    expect(rows).toHaveLength(2);
  });

  it("adds a line for a criterion the text does not have", () => {
    const { rows } = withServerVerdicts(card, [verdict("Tests pass", "pass", 3)]);
    expect(rows.at(-1)).toMatchObject({ id: "3", text: "Tests pass", verdict: { value: "held" } });
  });
});
