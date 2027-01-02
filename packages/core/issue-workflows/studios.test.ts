// @vitest-environment node
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ProjectPipelineSchema, ProjectSchema } from "../api/schemas";
import { deliveryKeys } from "../delivery/queries";
import { factoryKeys } from "../factory/queries";
import { refreshFactoryOnEvent } from "../factory/realtime";
import * as coalesced from "../realtime/coalesced-refresh";
import type { IssueWorkflow } from "../types";
import { hasStudios, projectStudio } from "./queries";

const workflow = (id: string, children: string[] = []) =>
  ({ id, is_default: id === "default", steps: children.map((c) => ({ status_key: c, child_workflow_id: c })) }) as unknown as IssueWorkflow;
const list = [workflow("default"), workflow("own"), workflow("studio"), workflow("pipeline", ["studio", "own"])];
const project = { workflow_id: "own", pipeline_workflow_id: "pipeline" };

describe("projectStudio", () => {
  it("names a studio of the pipeline, and nothing else", () => {
    expect(projectStudio(list, project, "studio")?.id).toBe("studio");
    for (const id of ["own", "pipeline", "default", "missing", null]) expect(projectStudio(list, project, id)).toBeNull();
    expect(projectStudio(list, { workflow_id: "own", pipeline_workflow_id: null }, "studio")).toBeNull();
    expect(list.filter(hasStudios).map((w) => w.id)).toEqual(["pipeline"]);
  });
});

describe("pipeline responses", () => {
  it("survives a malformed body and an older server's project", () => {
    expect(ProjectPipelineSchema.parse({})).toMatchObject({ pipeline_workflow_id: null, studios: [] });
    expect(ProjectPipelineSchema.safeParse({ studios: "no" }).success).toBe(false);
    expect(ProjectPipelineSchema.parse({ studios: [{ step_key: "a", workflow_id: "b", total: "x" }] }).studios[0]?.total).toBe(0);
    const old = { id: "p", workspace_id: "w", title: "t", description: null, icon: null, status: "planned", priority: "none", lead_type: null, lead_id: null, creator_type: null, creator_id: null, start_date: null, due_date: null, created_at: "", updated_at: "" };
    expect(ProjectSchema.parse(old).pipeline_workflow_id).toBeNull();
  });
});

describe("pipeline refresh", () => {
  it.each(["issue:updated", "task:completed", "project:updated", "issue_workflow:changed", "issue_status:changed"])(
    "follows %s",
    (type) => {
      const mark = vi.spyOn(coalesced, "markForCoalescedRefresh").mockImplementation(() => {});
      refreshFactoryOnEvent(new QueryClient(), "ws-1", type, {});
      expect(mark.mock.calls.at(-1)?.[2].map((f) => f.queryKey)).toContainEqual(factoryKeys.pipelines("ws-1"));
      mark.mockRestore();
    },
  );

  it("reads the links again when a task is passed on", () => {
    const mark = vi.spyOn(coalesced, "markForCoalescedRefresh").mockImplementation(() => {});
    refreshFactoryOnEvent(new QueryClient(), "ws-1", "issue:handoffs_changed", { issue_id: "i1" });
    expect(mark.mock.calls.flatMap((c) => c[2].map((f) => f.queryKey))).toContainEqual(deliveryKeys.linkLists("ws-1"));
    mark.mockRestore();
  });
});
