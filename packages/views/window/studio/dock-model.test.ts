// @vitest-environment node
import { describe, expect, it } from "vitest";
import { floorOfRank, foldOf, hueOfHex, litEntry, studioMove, type LitInput } from "./dock-model";

const studios = [
  { key: "draft", workflowId: "wf-1" },
  { key: "build", workflowId: "wf-2" },
];

const lit = (url: string, over: Partial<LitInput> = {}) => {
  const { pathname, searchParams } = new URL(url, "http://example.com");
  return litEntry({ pathname, search: searchParams, home: false, mode: null, projectId: "p1", studios, ...over });
};

describe("lit entry", () => {
  it("follows the address", () => {
    expect(lit("/acme/chat", { home: true })).toBe("home");
    expect(lit("/acme/inbox", { mode: "pilot" })).toBe("inbox");
    expect(lit("/acme/tracker")).toBe("issues");
    expect(lit("/acme/autopilots")).toBe("automations");
    expect(lit("/acme/autopilots/a-1", { studios: [], projectId: null })).toBe("automations");
    expect(lit("/acme/factory?project=p1")).toBe("pipeline");
    expect(lit("/acme/issues?project=p1")).toBe("pipeline");
    expect(lit("/acme/projects/p1")).toBe("pipeline");
    expect(lit("/acme/projects/p1/factory?factory=wf-2")).toEqual({ studio: "build" });
    expect(lit("/acme/factory?project=p1&factory=wf-1")).toEqual({ studio: "draft" });
  });

  it("lights nothing for another project or an unrelated page", () => {
    expect(lit("/acme/factory?project=p2")).toBeNull();
    expect(lit("/acme/projects/p2/factory?factory=wf-1")).toBeNull();
    expect(lit("/acme/settings")).toBeNull();
    // The numbers are a page of the space, though the factory draws them.
    expect(lit("/acme/issues?measures=1&project=p1", { mode: "tasks" })).toBeNull();
  });

  it("lights the studio of the task in hand, in any chain", () => {
    expect(lit("/acme/issues/ABC-1", { mode: "tasks", taskWorkflowId: "wf-2" })).toEqual({ studio: "build" });
    expect(lit("/acme/issues/ABC-1", { mode: "tasks", taskWorkflowId: null })).toBeNull();
    expect(lit("/acme/issues/ABC-1", { mode: "tasks", taskWorkflowId: "elsewhere" })).toBeNull();
    const seven = Array.from({ length: 7 }, (_, i) => ({ key: `étape-${i}`, workflowId: `f${i}` }));
    expect(lit("/acme/issues/ABC-1", { studios: seven, taskWorkflowId: "f6" })).toEqual({ studio: "étape-6" });
    expect(lit("/acme/issues/ABC-1", { studios: seven.slice(0, 1), taskWorkflowId: "f0" })).toEqual({ studio: "étape-0" });
  });

  it("falls back to the factory entry without a pipeline", () => {
    expect(lit("/acme/factory", { studios: [], projectId: null, mode: "tasks" })).toBe("factory");
    expect(lit("/acme/settings", { studios: [], projectId: null })).toBeNull();
  });
});

describe("dock fold", () => {
  it("folds by the room it has", () => {
    expect(foldOf(0, 900, 500)).toBe("full");
    expect(foldOf(900, 900, 500)).toBe("full");
    expect(foldOf(899, 900, 500)).toBe("compact");
    expect(foldOf(499, 900, 500)).toBe("menu");
  });
});

describe("studios", () => {
  it("gives a floor by rank and starts over after the last", () => {
    expect([0, 1, 2, 3, 4].map(floorOfRank)).toEqual(["chat", "review", "tasks", "pilot", "chat"]);
  });

  it("sees a task leave one studio for another, and nothing else", () => {
    const at = (a: number, b: number) => [
      { key: "draft", total: a },
      { key: "build", total: b },
    ];
    expect(studioMove(at(2, 0), at(1, 1))).toEqual({ from: "draft", to: "build" });
    expect(studioMove(at(2, 0), at(3, 0))).toBeNull();
    expect(studioMove([], at(1, 1))).toBeNull();
  });

  it("reads a hue from a catalog color only", () => {
    expect(hueOfHex("#ff0000")).toBeCloseTo(29.2, 0);
    expect(hueOfHex("blue")).toBeUndefined();
    expect(hueOfHex(null)).toBeUndefined();
  });
});
