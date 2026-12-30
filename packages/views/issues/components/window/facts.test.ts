// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { CardCriteria, CriterionState } from "@multica/core/issues/proofs";
import type { Attachment } from "@multica/core/types";
import { criteriaSegments, formatRunning, latestPicture, segmentState, waitStart } from "./facts";

const row = (id: string, over: Partial<CriterionState> = {}) =>
  ({ id, text: id, proof: null, verdict: null, ...over }) as CriterionState;
const proof = {} as NonNullable<CriterionState["proof"]>;
const verdict = (value: "held" | "not_held") => ({ value, commentId: "c", by: "Ada" });

describe("criteria segments", () => {
  it("reads a segment from its verdict, then from its proof", () => {
    expect(segmentState(row("a", { verdict: verdict("held") }))).toBe("held");
    expect(segmentState(row("b", { verdict: verdict("not_held"), proof }))).toBe("failed");
    expect(segmentState(row("c", { proof }))).toBe("checking");
    expect(segmentState(row("d"))).toBe("todo");
  });

  it("counts what holds and names the first that fails", () => {
    const card: CardCriteria = {
      rows: [row("a", { verdict: verdict("held") }), row("b", { verdict: verdict("not_held") })],
      unread: [],
      provedAt: null,
    };
    expect(criteriaSegments(card)).toMatchObject({ held: 1, failed: { id: "b" } });
  });

  it("gives no count without rows or with a table nobody could read", () => {
    expect(criteriaSegments(null)).toBeNull();
    expect(criteriaSegments({ rows: [], unread: [], provedAt: null })).toBeNull();
    expect(
      criteriaSegments({ rows: [row("a")], unread: [{ commentId: "c", what: "proof" }], provedAt: null }),
    ).toBeNull();
  });
});

describe("card times and picture", () => {
  it("writes a running clock", () => {
    expect(formatRunning(215_000)).toBe("3:35");
    expect(formatRunning(3_729_000)).toBe("1:02:09");
    expect(formatRunning(-5)).toBe("0:00");
  });

  it("waits since the last activity, else the last update", () => {
    const updated_at = "2026-01-02T00:00:00Z";
    expect(waitStart({ last_activity_at: "2026-01-01T00:00:00Z", updated_at })).toBe(Date.parse("2026-01-01T00:00:00Z"));
    expect(waitStart({ last_activity_at: undefined, updated_at })).toBe(Date.parse(updated_at));
  });

  it("takes the newest image only", () => {
    const file = (id: string, content_type: string, created_at: string) =>
      ({ id, content_type, created_at }) as Attachment;
    const files = [
      file("old", "image/png", "2026-01-01"),
      file("new", "image/jpeg", "2026-01-02"),
      file("doc", "application/pdf", "2026-01-03"),
    ];
    expect(latestPicture(files)?.id).toBe("new");
    expect(latestPicture(undefined)).toBeNull();
  });
});
