// @vitest-environment node
import { describe, expect, it } from "vitest";
import en from "../locales/en/common.json";
import fr from "../locales/fr/common.json";
import { formatDuration, formatSince, type DurationWords } from "./duration";

const wordsOf = (common: typeof en): DurationWords => (unit, value) => common.duration[unit].replace("{{value}}", value);
const english = wordsOf(en);

describe("formatDuration", () => {
  it.each([
    [0, "<1s"],
    [999, "<1s"],
    [45_000, "45s"],
    [60_000, "1m 00s"],
    [725_000, "12m 05s"],
    [3_600_000, "1h 00m"],
    [30_000_000, "8h 20m"],
    [86_400_000, "1d 0h"],
    [183_600_000, "2d 3h"],
    [Number.NaN, "<1s"],
    [-5_000, "<1s"],
  ])("writes %d ms as %s", (ms, text) => {
    expect(formatDuration(ms, english)).toBe(text);
  });

  it("writes each language's own units", () => {
    expect(formatDuration(183_600_000, wordsOf(fr))).toBe("2 j 3 h");
    expect(formatDuration(725_000, wordsOf(fr))).toBe("12 min 05 s");
  });

  it("counts from an instant, and says nothing without one", () => {
    const now = Date.parse("2026-01-01T01:00:00Z");
    expect(formatSince("2026-01-01T00:00:00Z", now, english)).toBe("1h 00m");
    expect(formatSince(now - 9_000, now, english)).toBe("9s");
    expect(formatSince(undefined, now, english)).toBe("");
    expect(formatSince("nope", now, english)).toBe("");
  });
});
