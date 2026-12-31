// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "@multica/core/types";
import { historyOf, returnsSince } from "./history";

const move = (from: string, to: string, at: string): TimelineEntry => ({
  type: "activity",
  id: at,
  actor_type: "member",
  actor_id: "u",
  action: "status_changed",
  details: { from, to },
  created_at: at,
});

describe("returnsSince", () => {
  it("counts the returns from the last release only", () => {
    const history = historyOf(
      [
        move("review", "build", "2026-01-01T01:00:00Z"),
        move("build", "review", "2026-01-01T02:00:00Z"),
        move("review", "build", "2026-01-01T03:00:00Z"),
      ],
      { status: "build", created_at: "2026-01-01T00:00:00Z" },
      ["build", "review"],
    );
    expect(returnsSince(history, "build", null)).toBe(2);
    expect(returnsSince(history, "build", "2026-01-01T02:30:00Z")).toBe(1);
    expect(returnsSince(history, "build", "2026-01-01T04:00:00Z")).toBe(0);
    expect(returnsSince(history, "review", null)).toBe(0);
  });
});
