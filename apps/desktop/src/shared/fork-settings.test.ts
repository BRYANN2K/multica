import { expect, it } from "vitest";
import { DEFAULT_FORK_SETTINGS, readForkSettings } from "./fork-settings";

it("starts with the usual choices", () => {
  expect(readForkSettings(null)).toEqual(DEFAULT_FORK_SETTINGS);
});

it("keeps what was chosen, and leaves out what makes no sense", () => {
  const read = readForkSettings({
    links: "system",
    agentBrowser: "no",
    terminalFontSize: 900,
    terminalGraceSeconds: -5,
    runIdleMinutes: 0,
    openRuns: false,
    unknown: 1,
  });
  expect(read).toEqual({ ...DEFAULT_FORK_SETTINGS, links: "system", runIdleMinutes: 0, openRuns: false });
});
