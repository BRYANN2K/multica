import { beforeEach, expect, it } from "vitest";
import type { TimelineEntry } from "../types";
import { snapshotOf, specChange, useSpecSnapshotStore } from "./spec-snapshot-store";

const AT = "2026-01-02T00:00:00Z";
const spec = [{ id: "AC-1", text: "One" }, { id: "AC-2", text: "Two" }];
const edited = (created_at: string) => ({ type: "activity", action: "description_updated", id: "e", actor_type: "member", actor_id: "m", created_at }) as TimelineEntry;

beforeEach(() => useSpecSnapshotStore.setState({ byIssue: {} }));

it("names only the criteria that changed since the proofs", () => {
  const kept = snapshotOf(AT, spec);
  expect(specChange(AT, spec, [edited("2026-01-03T00:00:00Z")], kept)).toEqual({ state: "same" });
  expect(specChange(AT, [spec[0]!, { id: "AC-2", text: "Two, and more" }, { id: "AC-3", text: "New" }], [], kept)).toEqual({ state: "changed", ids: new Set(["AC-2", "AC-3"]) });
});

it("says it does not know which, for a card nobody opened at the time", () => {
  expect(specChange(AT, spec, [edited("2026-01-01T00:00:00Z")], undefined)).toEqual({ state: "same" });
  expect(specChange(AT, spec, [edited("2026-01-03T00:00:00Z")], undefined)).toEqual({ state: "unknown" });
  expect(specChange(AT, spec, [edited("2026-01-03T00:00:00Z")], snapshotOf("2026-01-01T12:00:00Z", spec))).toEqual({ state: "unknown" });
  expect(specChange(null, spec, [edited(AT)], undefined)).toEqual({ state: "same" });
});

it("forgets the cards looked at longest ago", () => {
  const { keep } = useSpecSnapshotStore.getState();
  for (let i = 0; i < 205; i++) keep(`i${i}`, snapshotOf(AT, spec));
  keep("i10", snapshotOf(AT, spec));
  const kept = Object.keys(useSpecSnapshotStore.getState().byIssue);
  expect(kept).toHaveLength(200);
  expect(kept[0]).toBe("i5");
  expect(kept.at(-1)).toBe("i10");
});
