/** What a new factory can start from: a model, or a copy. Pure. */

import type { FactoryWorkflow } from "@multica/core/types";
import type { WorkflowTemplateId } from "../workflows/templates";
import { WORKFLOW_TEMPLATES } from "../workflows/templates";
import { blankStep, draftOf, order, type Draft, type DraftStep } from "./draft";

export function templateDraft(
  id: WorkflowTemplateId,
  words: { name: string; summary: string; statusName: (key: string) => string },
  statuses: readonly { key: string; name: string }[],
): Draft {
  const template = WORKFLOW_TEMPLATES.find((t) => t.id === id)!;
  const middle = template.columns.map((column): DraftStep => {
    if ("status" in column) return blankStep(column.status);
    const name = words.statusName(column.name);
    const existing = statuses.find((s) => s.name.toLowerCase() === name.toLowerCase());
    return existing ? blankStep(existing.key) : blankStep(`new:${column.name}`, { new_status: { name, category: column.category } });
  });
  return {
    name: words.name,
    description: words.summary,
    steps: order([...["backlog", "todo"].map((k) => blankStep(k)), ...middle, ...["blocked", "done", "cancelled"].map((k) => blankStep(k))]),
    lanes: [],
    zones: [],
  };
}

export const copyDraft = (workflow: FactoryWorkflow, name: string): Draft => ({ ...draftOf(workflow), name });
