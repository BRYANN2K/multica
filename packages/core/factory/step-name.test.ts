// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FactoryWorkflow } from "../types";
import { namingWorkflow, stepLook, stepName } from "./step-name";

const flow = (id: string, steps: object[], more: object = {}) => ({ id, steps, ...more }) as unknown as FactoryWorkflow;
const own = flow("own", [{ status_key: "todo", name: "Signal", icon: "radio-tower" }, { status_key: "qa", icon: "bug" }]);
const fallback = flow("default", [{ status_key: "todo", name: "Inbox" }], { is_default: true });

describe("the name of a step", () => {
  it("is its own inside its workflow, else its status's", () => {
    expect(stepName(own, "todo", "To do")).toBe("Signal");
    expect(stepName(own, "qa", "QA")).toBe("QA");
    expect(stepName(own, "gone", "Gone")).toBe("Gone");
    expect(stepName(null, "todo", "To do")).toBe("To do");
  });

  it("carries the icon, and leaves the rest of the look alone", () => {
    expect(stepLook(own, "todo", { name: "To do", icon: null, color: "#123456" })).toEqual({ name: "Signal", icon: "radio-tower", color: "#123456" });
    expect(stepLook(own, "qa", { name: "QA", icon: "eye" })).toEqual({ name: "QA", icon: "bug" });
    const status = { name: "To do" };
    expect(stepLook(fallback, "qa", status)).toBe(status);
  });

  it("takes the workflow the task follows, and none while its project is unknown", () => {
    const all = [own, fallback];
    expect(namingWorkflow(all, [], { workflow_id: "own", project_id: "p" })?.id).toBe("own");
    expect(namingWorkflow(all, [{ id: "p", workflow_id: "own" }], { workflow_id: null, project_id: "p" })?.id).toBe("own");
    expect(namingWorkflow(all, undefined, { workflow_id: null, project_id: "p" })).toBeNull();
    expect(namingWorkflow(all, undefined, { workflow_id: null, project_id: null })?.id).toBe("default");
  });
});
