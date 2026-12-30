// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { AgentTask } from "@multica/core/types";
import { dayFrom, dayStart, elapsed, hourMarks, ridge, runsOfDay } from "./pilot-day";

const at = (time: string) => Date.parse(`2026-03-10T${time}Z`);
const task = (start: string | null, end: string | null, over: Partial<AgentTask> = {}) =>
  ({
    started_at: start && `2026-03-10T${start}Z`,
    completed_at: end && `2026-03-10T${end}Z`,
    status: "completed",
    issue_id: "i1",
    ...over,
  }) as AgentTask;

describe("the day", () => {
  it("starts at the reader's midnight", () => {
    expect(dayStart(at("15:30:20"), "UTC")).toBe(at("00:00:00"));
    expect(dayStart(at("15:30:20"), "Asia/Tokyo")).toBe(at("15:00:00"));
  });

  it("keeps the part of each run that falls in it, and marks what ended well", () => {
    const yesterday = { started_at: "2026-03-09T23:00:00Z" };
    const runs = runsOfDay(
      [task("10:00:00", null, { status: "running" }), task(null, null), task("08:00:00", "09:00:00"), task("08:30:00", "08:40:00", { status: "failed" }), task("00:00:00", "01:00:00", yesterday)],
      at("00:00:00"),
      at("11:00:00"),
    );
    expect(runs.map((run) => [run.start, run.end, run.delivered])).toEqual([
      [at("00:00:00"), at("01:00:00"), "i1"],
      [at("08:00:00"), at("09:00:00"), "i1"],
      [at("08:30:00"), at("08:40:00"), null],
      [at("10:00:00"), at("11:00:00"), null],
    ]);
  });

  it("is drawn from the hour of the first run", () => {
    const runs = runsOfDay([task("08:20:00", "08:30:00")], at("00:00:00"), at("12:00:00"));
    expect(dayFrom([[], runs], at("00:00:00"), at("12:00:00"))).toBe(at("08:00:00"));
    expect(dayFrom([[]], at("00:00:00"), at("12:00:00"))).toBe(at("11:00:00"));
  });

  it("draws nothing flat and runs as hills", () => {
    expect(ridge([], at("08:00:00"), at("12:00:00"), 4)).toEqual([0, 0, 0, 0]);
    const values = ridge(runsOfDay([task("10:00:00", "11:00:00")], at("00:00:00"), at("12:00:00")), at("08:00:00"), at("13:00:00"), 5);
    expect(values.indexOf(Math.max(...values))).toBe(2);
    expect(values[0]).toBeLessThan(values[1]!);
  });

  it("writes hours and time spent", () => {
    expect(hourMarks(at("08:00:00"), at("16:00:00"))).toEqual([at("08:00:00"), at("10:00:00"), at("12:00:00"), at("14:00:00")]);
    expect(elapsed(74_000)).toBe("1:14");
    expect(elapsed(7_389_000)).toBe("2:03:09");
  });
});
