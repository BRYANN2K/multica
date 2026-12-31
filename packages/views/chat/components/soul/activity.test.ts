// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { TaskMessagePayload } from "@multica/core/types";
import { buildThinkingEntries, type ThinkingStepLabels } from "../../lib/thinking-steps";
import { soulActionOf, soulActivityOf } from "./activity";

const message = (type: TaskMessagePayload["type"], tool?: string) => ({ type, tool }) as TaskMessagePayload;
const working = (messages: TaskMessagePayload[], status = "running") =>
  soulActivityOf({ phase: "working", status, messages });

describe("soulActivityOf", () => {
  it.each([
    ["Bash", "running"],
    ["Read", "reading"],
    ["Grep", "searching"],
    ["Edit", "editing"],
    ["WebSearch", "browsing"],
    ["mystery_tool", "running"],
  ])("shows %s as %s", (tool, activity) => {
    expect(working([message("tool_use", tool)])).toBe(activity);
  });

  it("thinks before the first event, and writes when the last one is text", () => {
    expect(working([])).toBe("thinking");
    expect(working([message("thinking")])).toBe("thinking");
    expect(working([message("tool_use", "Read"), message("text")])).toBe("writing");
  });

  it("keeps the call while its result arrives", () => {
    expect(working([message("tool_use", "Read"), message("tool_result", "Read")])).toBe("reading");
  });

  it.each(["queued", "dispatched", "deferred", "waiting_local_directory"])("waits while %s", (status) => {
    expect(working([], status)).toBe("waiting");
  });

  it("waits when the agent is offline or the run is held", () => {
    expect(soulActivityOf({ phase: "working", status: "queued", availability: "offline" })).toBe("offline");
    expect(soulActivityOf({ phase: "working", status: "running", held: true })).toBe("waiting");
  });

  it.each(["writing", "done", "failed"] as const)("says %s once the steps are over", (phase) => {
    expect(soulActivityOf({ phase, status: "running", messages: [message("tool_use", "Read")] })).toBe(phase);
  });
});

describe("soulActionOf", () => {
  const labels = new Proxy({} as ThinkingStepLabels, {
    get: (_, key) => (value: unknown) => `${String(key)} ${typeof value === "string" ? value : ""}`.trim(),
  });

  it("is nothing without a call", () => {
    const { entries } = buildThinkingEntries([{ seq: 1, type: "thinking", content: "Hm" }], labels);
    expect(soulActionOf(entries, new Set())).toBeUndefined();
  });

  it("names the tool and the target of the last call", () => {
    const { entries } = buildThinkingEntries(
      [
        { seq: 1, type: "tool_use", tool: "Bash", callId: "a", input: { command: "make test" } },
        { seq: 2, type: "thinking", content: "Hm" },
      ],
      labels,
    );
    expect(soulActionOf(entries, new Set())).toContain("make test");
  });
});
