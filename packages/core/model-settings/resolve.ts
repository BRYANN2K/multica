/**
 * Which setting applies, and what a run would try, worked out as the server does
 * (`server/internal/modelsetting`). The server stays the authority: this says
 * on screen what it will do.
 */

import { parseModelFallbacks } from "../agents/model-fallbacks";
import type { Agent, FactoryStep, FactoryWorkflow, ModelRow, ModelSetting } from "../types";

export type ModelLevel = "run" | "task" | "lane" | "step" | "agent";

export interface ModelChoice {
  /** Undefined follows the agent. */
  setting?: ModelSetting;
  source: ModelLevel;
}

export const isModelSet = (setting: ModelSetting | null | undefined): setting is ModelSetting =>
  !!setting?.provider;

/** The most precise level that says something, as a whole. */
export function closestSetting(levels: Partial<Record<Exclude<ModelLevel, "agent">, ModelSetting | null>>): ModelChoice {
  for (const source of ["run", "task", "lane", "step"] as const) {
    const setting = levels[source];
    if (isModelSet(setting)) return { setting, source };
  }
  return { source: "agent" };
}

export const laneTakesStep = (step: Pick<FactoryStep, "lane_keys">, laneKey: string) =>
  !laneKey || !step.lane_keys?.length || step.lane_keys.includes(laneKey);

/** What the workflow says for a step on a lane; "" is every lane. */
export function stepChoice(step: FactoryStep | undefined, laneKey: string): ModelChoice {
  return closestSetting({ lane: laneKey ? step?.lane_models?.[laneKey] : undefined, step: step?.model_setting });
}

/** The agent's own model and backups, as a setting. */
export function agentSetting(agent: Agent | undefined, provider: string): ModelSetting {
  return {
    provider,
    model: agent?.model ?? "",
    thinking_level: agent?.thinking_level ?? "",
    fallbacks: parseModelFallbacks(agent?.runtime_config).rows,
  };
}

const row = ({ provider, model, thinking_level }: ModelRow): ModelRow => ({ provider, model, thinking_level });

/** The models a run tries, in order. */
export function runRows(choice: ModelChoice, own: ModelSetting): ModelRow[] {
  const mine = [row(own), ...(own.fallbacks ?? []).map(row)];
  const chosen = choice.setting;
  const all = chosen
    ? [row(chosen), ...(chosen.fallbacks ?? []).map(row), ...(chosen.on_exhausted === "agent" ? mine : [])]
    : mine;
  const seen = new Set<string>();
  return all.filter((r) => {
    const key = `${r.provider}\n${r.model}\n${r.thinking_level}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

const modelName = (model: string) => model.trim().toLowerCase().replace(/(-\d{8}|\[[^\]]*\])+$/, "");

/** The same model, or possibly: a default cannot be told apart from another. */
export function sameModel(a: ModelRow, b: ModelRow): boolean {
  if (a.provider.toLowerCase() !== b.provider.toLowerCase()) return false;
  const x = modelName(a.model);
  const y = modelName(b.model);
  return !x || !y || x === y;
}

export interface ModelClash {
  /** "" for a workflow without lanes. */
  laneKey: string;
  steps: string[];
  /** Every clashing step has a backup that differs, which takes its place. */
  covered: boolean;
}

/**
 * The lanes where a checking step is planned on the model of the step that
 * writes the code: the closest writing step before it on that lane, or after it
 * when none comes before. What really ran decides at claim.
 */
export function modelClashes(
  workflow: Pick<FactoryWorkflow, "steps" | "lanes">,
  ownOf: (step: FactoryStep) => ModelSetting | undefined,
): ModelClash[] {
  const lanes = workflow.lanes?.length ? workflow.lanes.map((lane) => lane.key) : [""];
  return lanes.flatMap((laneKey) => {
    const path = workflow.steps.filter((step) => laneTakesStep(step, laneKey));
    const rowsOf = (step: FactoryStep) => {
      const own = ownOf(step);
      return own ? runRows(stepChoice(step, laneKey), own) : [];
    };
    const clashing: { key: string; covered: boolean }[] = [];
    path.forEach((step, at) => {
      if (step.code_role !== "check") return;
      const writer =
        path.slice(0, at).findLast((s) => s.code_role === "write") ?? path.slice(at).find((s) => s.code_role === "write");
      const written = writer && rowsOf(writer)[0];
      const rows = rowsOf(step);
      if (written && rows[0] && sameModel(rows[0], written)) {
        clashing.push({ key: step.status_key, covered: rows.some((r) => !sameModel(r, written)) });
      }
    });
    return clashing.length
      ? [{ laneKey, steps: clashing.map((c) => c.key), covered: clashing.every((c) => c.covered) }]
      : [];
  });
}
