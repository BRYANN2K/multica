// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { IssueWorkflowStep } from "@multica/core/types";
import { handedTo, projectSeed, starter, taskScreen } from "./task-plan-model";

const at = (path: string, extra: Partial<Parameters<typeof taskScreen>[0]> = {}) => {
  const url = new URL(path, "http://app");
  return taskScreen({ pathname: url.pathname, searchParams: url.searchParams, ...extra });
};
const step = (type: string, id: string | null = null) => ({ handler: { type, id } }) as IssueWorkflowStep;
const empty = { title: "", description: "" };

describe("taskScreen", () => {
  it("reads the project of its own address", () => {
    expect(at("/acme/projects/p1")).toEqual({ projectId: "p1" });
    expect(at("/acme/projects/p1/factory")).toEqual({ projectId: "p1" });
  });

  it("reads the filters of the factory page", () => {
    expect(at("/acme/factory?project=p1&factory=f1&layout=board")).toEqual({ projectId: "p1", factoryId: "f1" });
  });

  it("knows the remembered factory only where one is drawn", () => {
    expect(at("/acme/factory", { remembered: "f1" })).toEqual({ factoryId: "f1" });
    expect(at("/acme/factory?layout=list", { remembered: "f1" }).factoryId).toBeUndefined();
    expect(at("/acme/issues?factory=all", { remembered: "f1" }).factoryId).toBeUndefined();
  });

  it("falls back on the project the app has open", () => {
    expect(at("/acme/inbox", { openProjectId: "p2" })).toEqual({ projectId: "p2" });
  });
});

describe("projectSeed", () => {
  it("takes what the door says, and says where it came from", () => {
    expect(projectSeed({ project_id: "p1", source: "chat" }, empty, { projectId: "p2" })).toEqual({
      projectId: "p1",
      origin: "chat",
    });
  });

  it("leaves the project to the factory it was opened from, not to an untouched draft", () => {
    const left = { title: "", description: "", projectId: "p1" };
    expect(projectSeed({ source: "factory", workflow_id: "w1" }, left, {})).toEqual({ projectId: undefined, origin: null });
    expect(projectSeed({ source: "factory", workflow_id: "w1" }, { ...left, title: "Typed" }, {})).toEqual({ projectId: "p1", origin: "draft" });
  });

  it("keeps a chosen absence of project when asked for another one", () => {
    expect(projectSeed({ project_id: null, source: "again" }, empty, { projectId: "p2" })).toEqual({
      projectId: undefined,
      origin: "again",
    });
  });

  it("keeps the project of typed text over the one on screen", () => {
    const draft = { title: "Typed", description: "", projectId: "p1" };
    expect(projectSeed(null, draft, { projectId: "p2" })).toEqual({ projectId: "p1", origin: "draft" });
  });

  it("takes the screen over an empty draft", () => {
    const draft = { ...empty, projectId: "p1" };
    expect(projectSeed(null, draft, { projectId: "p2" })).toEqual({ projectId: "p2", origin: "screen" });
  });
});

describe("starter", () => {
  const project = { lead_type: "member" as const, lead_id: "u9" };

  it("says nobody when no one is named and the step hands nothing over", () => {
    expect(starter({ step: undefined, project: null, parked: false })).toEqual({ kind: "nobody" });
  });

  it("names the handler of the step when no one is picked", () => {
    expect(starter({ step: step("agent", "a1"), project, parked: false })).toEqual({
      kind: "agent",
      id: "a1",
      byFactory: true,
    });
    expect(handedTo(step("project_lead"), project, "u1")).toEqual({ type: "member", id: "u9" });
    expect(handedTo(step("creator"), project, "u1")).toEqual({ type: "member", id: "u1" });
  });

  it("lets a named assignee win, and asks the server whether an agent runs", () => {
    expect(
      starter({ assigneeType: "agent", assigneeId: "a2", step: step("agent", "a1"), project, parked: false }),
    ).toEqual({ kind: "ask_server", type: "agent", id: "a2" });
  });

  it("starts nothing in a parked status", () => {
    expect(starter({ assigneeType: "squad", assigneeId: "s1", step: undefined, project, parked: true })).toEqual({
      kind: "parked",
      assignee: { type: "squad", id: "s1" },
    });
  });
});
