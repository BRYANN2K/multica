// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { InboxItem } from "@multica/core/types";
import { cursorRow, pickRows, pilotRows } from "./pilot-groups";
import type { Decision } from "./pilot-model";
import { newsRows } from "./pilot-news";

const decision = (n: number, status: string, stopped = false) =>
  ({ key: `d${n}`, stopped, card: { issue: { id: `i${n}`, status } }, issueId: `i${n}`, notice: null }) as unknown as Decision;

const item = (id: string, issue_id: string | null, more: Partial<InboxItem> = {}) =>
  ({ id, issue_id, type: "new_comment", actor_type: "member", read: false, archived: false, details: {}, created_at: "2026-01-01T00:00:00Z", ...more }) as InboxItem;

const ranks: Record<string, number> = { go: 1, read: 2 };
const rows = (decisions: Decision[], open: Record<string, boolean> = {}) =>
  pilotRows({ decisions, news: [], open, stepRank: (d) => ranks[d.card!.issue.status] ?? 9 });
const shape = (decisions: Decision[], open?: Record<string, boolean>) =>
  rows(decisions, open).map((row) => (row.kind === "group" ? `${row.status}:${row.count}:${row.open ? "open" : "folded"}` : row.kind === "decision" ? row.key : row.kind));

describe("pilot rows", () => {
  const many = [decision(0, "go", true), ...Array.from({ length: 6 }, (_, i) => decision(i + 1, "read")), ...Array.from({ length: 4 }, (_, i) => decision(i + 7, "go"))];

  it("puts what is stopped first, open, then one folded group for each step in workflow order", () => {
    expect(shape(many)).toEqual(["head", "d0", "head", "go:4:folded", "read:6:folded", "news"]);
  });

  it("opens the groups the person opened", () => {
    expect(shape(many, { "step:go": true })).toEqual(["head", "d0", "head", "go:4:open", "d7", "d8", "d9", "d10", "read:6:folded", "news"]);
  });

  it("starts open when there is little to hide, or nothing else to show", () => {
    expect(shape([decision(1, "read"), decision(2, "go")])).toEqual(["head", "go:1:open", "d2", "read:1:open", "d1", "news"]);
    expect(shape(many.slice(1))).toEqual(["head", "go:4:open", "d7", "d8", "d9", "d10", "read:6:folded", "news"]);
  });

  it("gives the place of a settled decision to the next one, else the one before", () => {
    const picks = pickRows(rows([decision(1, "go"), decision(2, "go"), decision(3, "go")]));
    const without = (key: string) => picks.filter((row) => row.key !== key);
    expect(cursorRow(without("d2"), "d2", 2)?.key).toBe("d3");
    expect(cursorRow(without("d3"), "d3", 3)?.key).toBe("d2");
  });
});

describe("what is new", () => {
  const waiting = [decision(1, "go")];

  it("shows one row for each task with something unread", () => {
    const news = newsRows([item("a", "i5"), item("b", "i5"), item("c", null), item("d", "i6", { read: true }), item("e", "i7", { archived: true })], waiting);
    expect(news.map((row) => [row.item.issue_id, row.count])).toEqual([["i5", 2], [null, 1]]);
  });

  it("does not say twice what a decision says, but keeps what a person wrote", () => {
    const news = newsRows([item("a", "i1", { type: "status_changed" }), item("b", "i1", { actor_type: "agent" })], waiting);
    expect(news).toEqual([]);
    expect(newsRows([item("c", "i1", { details: { comment_id: "x" } })], waiting)).toHaveLength(1);
  });

  it("leaves out what is snoozed", () => {
    expect(newsRows([item("a", "i5", { snoozed_until: "2999-01-01T00:00:00Z" } as Partial<InboxItem>)], waiting)).toEqual([]);
  });

  it("puts first what names the person, and marks it", () => {
    const news = newsRows(
      [
        item("a", "i5", { created_at: "2026-01-03T00:00:00Z" }),
        item("b", "i6", { created_at: "2026-01-02T00:00:00Z" }),
        // Older than the comment on the same task: it is still the one that names them.
        item("c", "i7", { type: "mentioned", created_at: "2026-01-01T00:00:00Z" }),
        item("d", "i7", { created_at: "2026-01-04T00:00:00Z" }),
      ],
      [],
    );
    expect(news.map((row) => [row.item.id, row.count, !!row.named])).toEqual([["c", 2, true], ["a", 1, false], ["b", 1, false]]);
  });
});
