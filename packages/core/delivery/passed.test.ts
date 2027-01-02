// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SearchIssueResult } from "../types";
import type { PassedIssue } from "../types/handoff";
import { foldPassed } from "./passed";

const known = (id: string, from: string | null = null, status = "todo"): PassedIssue => ({
  id, identifier: `T-${id.charCodeAt(0)}`, title: `Title ${id}`, status, project_id: "p", workflow_id: `wf-${id}`, passed_from: from,
});
const hit = (id: string) => ({ id, identifier: `T-${id.charCodeAt(0)}`, number: id.charCodeAt(0), title: `Title ${id}`, status: "todo", assignee_type: "agent", assignee_id: "x", matched_snippet: `says ${id}` }) as SearchIssueResult;
const fold = (hits: string[], tasks: PassedIssue[], named?: string) => {
  const out = foldPassed(hits.map(hit), tasks, (issue) => issue.status === "dropped", (issue) => issue.id === named);
  return { shown: out.issues.map((issue) => issue.id).join(), behind: (id: string) => (out.others.get(id) ?? []).map((issue) => issue.id).join(), out };
};

describe("foldPassed", () => {
  const line = [known("a"), known("b", "a"), known("c", "b")];

  it("shows a line once, where the work is, at the place of its first hit", () => {
    const { shown, behind } = fold(["x", "b", "a", "c", "y"], line);
    expect(shown).toBe("x,c,y");
    expect(behind("c")).toBe("a,b");
    expect(behind("x")).toBe("");
  });

  it("leads from an earlier task alone to where the work is, with what was found", () => {
    const { shown, out } = fold(["a"], line);
    expect(shown).toBe("c");
    expect(out.issues[0]).toMatchObject({ identifier: "T-99", number: 99, title: "Title c", workflow_id: "wf-c", matched_snippet: "says a", assignee_id: null });
  });

  it("keeps the task that was asked for by its number", () => {
    const { shown, behind } = fold(["a"], line, "a");
    expect(shown).toBe("a");
    expect(behind("a")).toBe("b,c");
  });

  it("stays where the work is when what came next was given up", () => {
    expect(fold(["a", "b", "c"], [known("a"), known("b", "a"), known("c", "b", "dropped")]).shown).toBe("b");
    expect(fold(["a"], [known("a", null, "dropped")]).shown).toBe("a");
  });

  it("shows both tasks a work was split into", () => {
    const { shown, behind } = fold(["a", "b", "c"], [known("a"), known("b", "a"), known("c", "a")]);
    expect(shown).toBe("b,c");
    expect(behind("c")).toBe("a");
  });

  it("ends on links that turn in a circle", () => {
    expect(fold(["a", "b"], [known("a", "b"), known("b", "a")]).shown.split(",").sort()).toEqual(["a", "b"]);
  });
});
