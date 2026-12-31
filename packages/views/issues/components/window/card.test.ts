import { describe, expect, it } from "vitest";
import type { PlanCard } from "@multica/core/projects/plan";
import { windowCardClass } from "./card";

// The link of a board card is stretched behind its content. A positioned content
// paints over it and takes the click.
describe("windowCardClass", () => {
  it.each([undefined, { ask: "approve" } as unknown as PlanCard])("leaves the click to the link behind", (card) => {
    expect(windowCardClass(card)).not.toMatch(/\b(relative|absolute|sticky|fixed|isolate|z-\d+)\b/);
  });
  it("marks a card that waits for the person", () => {
    expect(windowCardClass({ ask: "approve" } as unknown as PlanCard)).toContain("border-warning");
  });
});
