// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FactoryWorkflow, StartingPoint } from "../types";
import { ticketKind } from "./ticket-kind";

const studio = (key: string, starting_points?: StartingPoint[]) => ({ key, workflow: { id: key, starting_points } as FactoryWorkflow });
const named = (studios: ReturnType<typeof studio>[], labels: string[]) => {
  const kind = ticketKind(studios, labels);
  return kind && `${kind.studio.key}/${kind.point.key}`;
};

describe("ticketKind", () => {
  const studios = [
    studio("taller", [{ key: "idea", name: "Idea" }, { key: "fix", name: "Avería", labels: ["bug", "Regression"] }]),
    studio("horno", [{ key: "care", name: "Cuidado" }]),
    studio("bare"),
  ];

  it("reads the labels a workflow names, whatever their case", () => {
    expect(named(studios, ["BUG "])).toBe("taller/fix");
    expect(named(studios, ["kitchen", "regression"])).toBe("taller/fix");
  });

  it("falls back to the name only where no label is named", () => {
    expect(named(studios, ["cuidado"])).toBe("horno/care");
    expect(named(studios, ["Avería"])).toBeNull();
    expect(named(studios, ["idea", "bug"])).toBe("taller/fix");
  });

  it("says nothing without a source", () => {
    expect(named(studios, [])).toBeNull();
    expect(named(studios, ["", "kitchen"])).toBeNull();
    expect(named([], ["bug"])).toBeNull();
  });
});
