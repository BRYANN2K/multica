import { ApiError } from "@multica/core/api";
import type { IssueWorkflowMappingPlan } from "@multica/core/types";

/** The plan of the tasks to move that a refused save carries. */
export function mappingPlanFrom(err: unknown): IssueWorkflowMappingPlan | null {
  if (!(err instanceof ApiError) || err.status !== 409 || !err.body || typeof err.body !== "object") return null;
  const body = err.body as { code?: unknown; plan?: IssueWorkflowMappingPlan };
  if (body.code !== "workflow_status_mapping_required" || !body.plan) return null;
  return { ...body.plan, unchanged: body.plan.unchanged ?? [] };
}

/** Which part moved under a refused draft write or publish, if that is why it was refused. */
export function refusalOf(err: unknown): "draft" | "published" | null {
  if (!(err instanceof ApiError) || err.status !== 409 || !err.body || typeof err.body !== "object") return null;
  const { code } = err.body as { code?: unknown };
  if (code === "workflow_draft_changed") return "draft";
  return code === "workflow_changed" ? "published" : null;
}
