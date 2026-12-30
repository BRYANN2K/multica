// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Visit } from "../../utils/workflow-history";
import { taskPath } from "./task-path-data";

const visit = (status: string, duration: number | null) => ({ status, duration }) as Visit;

describe("task path", () => {
  it("adds the time of every visit and counts the moves back", () => {
    const { steps, returns } = taskPath(["todo", "doing", "review"], "review", [
      visit("todo", 10),
      visit("doing", 20),
      visit("review", 5),
      visit("doing", 30),
      visit("review", null),
      visit("doing", null),
      visit("review", null),
    ]);
    expect(steps.map((s) => s.duration)).toEqual([10, 50, 5]);
    expect(steps.map((s) => s.current)).toEqual([false, false, true]);
    expect(returns).toEqual([{ from: 2, to: 1, count: 2, lane: 0 }]);
  });

  it("stacks the returns that cross, the shortest lowest", () => {
    const { returns } = taskPath(["todo", "doing", "review", "test", "done"], "done", [
      visit("review", 1),
      visit("todo", 1),
      visit("review", 1),
      visit("doing", 1),
      visit("done", 1),
      visit("test", 1),
    ]);
    expect(returns.map((r) => [r.from, r.to, r.lane])).toEqual([
      [2, 1, 0],
      [4, 3, 0],
      [2, 0, 1],
    ]);
  });

  it("keeps a status the workflow no longer lists", () => {
    const { steps } = taskPath(["todo"], "gone", []);
    expect(steps.map((s) => s.status)).toEqual(["todo", "gone"]);
    expect(steps[0]).toMatchObject({ visited: false, duration: null });
  });
});
