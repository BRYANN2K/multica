// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { IssueWorkflow } from "../types";
import { laneNext } from "./lane-exits";

const step = (key: string, lanes: string[] = [], next: string | null = null) => ({
  status_key: key,
  lane_keys: lanes,
  next_status_key: next,
  back_status_key: null,
  handler: { type: "none", id: null },
});
const workflow = (steps: unknown[], lanes: string[], def: string | null = null) =>
  ({ id: "w", steps, lanes: lanes.map((key) => ({ key, name: key })), default_lane_key: def }) as unknown as IssueWorkflow;

describe("the step that follows, in the task's lane", () => {
  it("passes over a step the lane does not take", () => {
    const w = workflow([step("eins"), step("zwei", ["lang"]), step("drei")], ["kurz", "lang"]);
    expect(laneNext(w, { status: "eins", lane_key: "kurz" })).toBe("drei");
    expect(laneNext(w, { status: "eins", lane_key: "lang" })).toBe("zwei");
  });

  it("follows a named next step through those the lane skips", () => {
    const w = workflow([step("a", [], "c"), step("b"), step("c", ["x"], "e"), step("d"), step("e")], ["x", "y"]);
    expect(laneNext(w, { status: "a", lane_key: "y" })).toBe("e");
  });

  it("uses the default lane for a task without one, and counts a step whose lanes are gone as everyone's", () => {
    const w = workflow([step("a"), step("b", ["x"]), step("c", ["removed"]), step("d")], ["x", "y"], "y");
    expect(laneNext(w, { status: "a", lane_key: null })).toBe("c");
  });

  it("offers nothing at the end, in a loop of skipped steps, off the workflow or without one", () => {
    expect(laneNext(workflow([step("solo")], []), { status: "solo", lane_key: null })).toBeNull();
    const loop = workflow([step("a", [], "b"), step("b", ["x"], "c"), step("c", ["x"], "b")], ["x", "y"]);
    expect(laneNext(loop, { status: "a", lane_key: "y" })).toBeNull();
    expect(laneNext(loop, { status: "elsewhere", lane_key: "y" })).toBeNull();
    expect(laneNext(null, { status: "a", lane_key: null })).toBeNull();
  });

  it("works without lanes and skips steps set aside", () => {
    const w = workflow([step("a"), step("dropped"), step("z")], []);
    expect(laneNext(w, { status: "a", lane_key: null }, (s) => s === "dropped")).toBe("z");
  });
});
