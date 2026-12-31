// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { IssueWorkflowMappingPlan } from "@multica/core/types";
import { blankStep } from "./draft";
import { nearestPlan } from "./mapping-plan";

const step = (key: string, type: "none" | "agent" | "member" = "none") =>
  blankStep(key, { handler: type === "none" ? { type } : { type, id: key } });
const path = [step("todo"), step("read", "agent"), step("code", "agent"), step("gate"), step("try", "agent"), step("merge", "member")];
const plan = (key: string): IssueWorkflowMappingPlan => ({
  total_issues: 2,
  affected_issues: 2,
  required: [{ status_key: key, issue_count: 2, suggested_status_key: "read" }],
  unchanged: [],
});
const offered = (removed: string, before = path) =>
  nearestPlan(plan(removed), before, before.filter((s) => s.status_key !== removed)).required[0]!.suggested_status_key;

describe("the step offered for the tasks of a removed one", () => {
  it("is the nearest step before it, not an early one", () => {
    expect(offered("try")).toBe("gate");
  });
  it("skips steps that were removed with it", () => {
    expect(nearestPlan(plan("try"), path, path.slice(0, 3)).required[0]!.suggested_status_key).toBe("code");
  });
  it("prefers the quiet neighbour to one that starts work", () => {
    expect(offered("code")).toBe("gate");
  });
  it("is the one after it when none stayed before", () => {
    expect(nearestPlan(plan("read"), path.slice(1), path.slice(2)).required[0]!.suggested_status_key).toBe("code");
  });
  it("keeps the server's choice for a status that was not on the path", () => {
    expect(offered("elsewhere")).toBe("read");
  });
});
