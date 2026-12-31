import { ApiError } from "@multica/core/api";
import type { IssueWorkflowMappingPlan } from "@multica/core/types";
import type { DraftStep } from "./draft";

/** The plan of the tasks to move that a refused save carries. */
export function mappingPlanFrom(err: unknown): IssueWorkflowMappingPlan | null {
  if (!(err instanceof ApiError) || err.status !== 409 || !err.body || typeof err.body !== "object") return null;
  const body = err.body as { code?: unknown; plan?: IssueWorkflowMappingPlan };
  if (body.code !== "workflow_status_mapping_required" || !body.plan) return null;
  return { ...body.plan, unchanged: body.plan.unchanged ?? [] };
}

const startsWork = (step: DraftStep) => step.handler.type === "agent" || step.handler.type === "squad";

/**
 * Where to offer the tasks of a removed step: the nearest step that stayed on
 * the path, before it, else after it. When that one starts a run and the step
 * on the other side waits for nobody and starts none, the quiet one is offered.
 * `before` is the path in use, `after` the one being saved.
 */
export function nearestPlan(plan: IssueWorkflowMappingPlan, before: DraftStep[], after: DraftStep[]): IssueWorkflowMappingPlan {
  const kept = new Map(after.map((step) => [step.status_key, step]));
  const stayed = (steps: DraftStep[]) => steps.map((step) => kept.get(step.status_key)).find(Boolean);
  return {
    ...plan,
    required: plan.required.map((req) => {
      const at = before.findIndex((step) => step.status_key === req.status_key);
      if (at < 0) return req;
      const earlier = stayed(before.slice(0, at).reverse());
      const later = stayed(before.slice(at + 1));
      let offer = earlier ?? later;
      if (offer && startsWork(offer) && later?.handler.type === "none") offer = later;
      return offer ? { ...req, suggested_status_key: offer.status_key } : req;
    }),
  };
}

/** Which part moved under a refused draft write or publish, if that is why it was refused. */
export function refusalOf(err: unknown): "draft" | "published" | null {
  if (!(err instanceof ApiError) || err.status !== 409 || !err.body || typeof err.body !== "object") return null;
  const { code } = err.body as { code?: unknown };
  if (code === "workflow_draft_changed") return "draft";
  return code === "workflow_changed" ? "published" : null;
}
