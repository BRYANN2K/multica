// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  COLUMN_GAP,
  COLUMN_WIDTH,
  FOLDED_WIDTH,
  stepLineLayout,
  type StepLineItem,
} from "./step-line-layout";

const step = (key: string, over: Partial<StepLineItem> = {}): StepLineItem => ({
  key,
  label: key,
  tone: "idle",
  folded: false,
  backKey: null,
  ...over,
});

describe("step line", () => {
  it("places nodes over open and folded columns", () => {
    const { x, width } = stepLineLayout([step("a"), step("b", { folded: true }), step("c")]);
    expect(x.get("b")).toBe(COLUMN_WIDTH + COLUMN_GAP + FOLDED_WIDTH / 2);
    expect(width).toBe(2 * COLUMN_WIDTH + FOLDED_WIDTH + 2 * COLUMN_GAP);
  });

  it("draws an arc for a way back, and none for a way forward or unknown", () => {
    const { arcs } = stepLineLayout([
      step("a", { backKey: "b" }),
      step("b", { backKey: "a" }),
      step("c", { backKey: "gone" }),
    ]);
    expect(arcs.map((arc) => [arc.from, arc.to])).toEqual([["b", "a"]]);
  });
});
