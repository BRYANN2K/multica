// @vitest-environment node
import { describe, expect, it } from "vitest";
import { setUpkeepLane, type Draft } from "./draft";

const draft = { lanes: [{ key: "full", name: "Full" }, { key: "care", name: "Care", letter: "C" }] } as Draft;

describe("the lane for upkeep", () => {
  it("is one lane at most, and can be none", () => {
    const care = setUpkeepLane(draft, "care");
    expect(care.lanes).toEqual([{ key: "full", name: "Full" }, { key: "care", name: "Care", letter: "C", upkeep: true }]);
    expect(setUpkeepLane(care, "full").lanes.filter((lane) => lane.upkeep).map((lane) => lane.key)).toEqual(["full"]);
    expect(setUpkeepLane(care, null).lanes).toEqual(draft.lanes);
  });
});
