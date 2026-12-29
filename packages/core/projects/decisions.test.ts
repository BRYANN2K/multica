import { expect, it } from "vitest";
import type { Issue, IssueWorkflow } from "../types";
import { decisionChoices, doneStatus, heldBy, isDecision } from "./decisions";

it("reads the choices listed under their title only", () => {
  const text = "Which one?\n\n- Not this\n\n## Choices\n\nPick one.\n\n1. **A day**\n2. A week\n   - with a detail\n\n## Notes\n\n- Nor this";
  expect(decisionChoices(text, "Choix, Choices")).toEqual(["**A day**", "A week"]);
  expect(decisionChoices("No list", "Choix, Choices")).toEqual([]);
});

it("knows a decision by its label, however it is written", () => {
  expect(isDecision({ labels: [{ name: "Decision" }] } as Issue, "decision ")).toBe(true);
  expect(isDecision({ labels: [] }, "decision")).toBe(false);
  expect(isDecision({}, "decision")).toBe(false);
});

it("tells the cards it frees from those something else holds", () => {
  const card = (id: string, ...blockers: [string, boolean][]) => ({ id, blocked_by: blockers.map(([b, closed]) => ({ id: b, closed })) }) as unknown as Issue;
  const { freed, others } = heldBy("d", [card("a", ["d", false]), card("b", ["d", false], ["x", true]), card("c", ["d", false], ["x", false]), card("e")]);
  expect([freed.map(({ id }) => id), others.map(({ id }) => id)]).toEqual([["a", "b"], ["c"]]);
});

it("closes where the workflow ends, else on the first status that means done", () => {
  const statuses = { categoryOf: (key: string) => (["live", "shipped"].includes(key) ? "done" : "started"), inCategory: () => [{ key: "shipped" }] };
  const workflow = { steps: [{ status_key: "build" }, { status_key: "live" }] } as unknown as IssueWorkflow;
  expect(doneStatus(workflow, statuses)).toBe("live");
  expect(doneStatus(null, statuses)).toBe("shipped");
  expect(doneStatus(null, { ...statuses, inCategory: () => [] })).toBeNull();
});
