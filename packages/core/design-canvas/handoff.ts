/**
 * What the studio that follows would receive of a task, read from what the
 * task holds now. Same shape as the contract a handoff carries.
 */
import type { CriterionState } from "../issues/proofs";
import type { CanvasFrameStatusCategory } from "./schemas";

export interface DesignHandoffContract {
  schema_version: 1;
  criteria: { number: string; text: string; result: "pass" | "fail" | "unknown" }[];
  decided: string[];
  links: { label: string; url: string }[];
  /** What the design leaves undone, in the words given. */
  not_checked: string[];
}

export interface HandoffScreen {
  name: string;
  url: string;
  category: CanvasFrameStatusCategory;
  missing: readonly string[];
}

const RESULT = { held: "pass", not_held: "fail", not_proven: "unknown" } as const;

const isSignedOff = (category: CanvasFrameStatusCategory) => category === "approved" || category === "done";

export function designHandoff({
  screens,
  criteria,
  choices,
  words,
}: {
  screens: readonly HandoffScreen[];
  criteria: readonly CriterionState[];
  /** The choices an agent declared, as it wrote them. */
  choices: string | null;
  words: { notApproved: (screen: string) => string; missing: (screen: string, state: string) => string };
}): DesignHandoffContract {
  return {
    schema_version: 1,
    criteria: criteria.map(({ id, text, verdict }) => ({
      number: id,
      text: text ?? "",
      result: verdict ? RESULT[verdict.value] : "unknown",
    })),
    decided: (choices ?? "")
      .split("\n")
      .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim())
      .filter(Boolean),
    // Only what a person signed off goes on.
    links: screens.filter((s) => isSignedOff(s.category)).map(({ name, url }) => ({ label: name, url })),
    not_checked: screens.flatMap((s) => [
      ...(isSignedOff(s.category) ? [] : [words.notApproved(s.name)]),
      ...s.missing.map((state) => words.missing(s.name, state)),
    ]),
  };
}

/** The studio after the one a workflow fills, or null at the end or outside of the pipeline. */
export function studioAfter<T extends { workflow_id: string }>(
  studios: readonly T[] | undefined,
  workflowId: string | null | undefined,
): T | null {
  const at = workflowId ? (studios ?? []).findIndex((s) => s.workflow_id === workflowId) : -1;
  return at < 0 ? null : (studios![at + 1] ?? null);
}

export interface DesignSystemUse<C, T> {
  /** Used on the screens: made since the task began, changed since, or as they were. */
  added: C[];
  changed: C[];
  reused: C[];
  changedTokens: T[];
}

/** What the task's screens took from the canvas's components and tokens, and what was made for them. */
export function designSystemUse<
  C extends { id: string; createdAt: number; updatedAt: number },
  T extends { updatedAt: number },
>(
  frames: readonly { componentIds?: readonly string[] }[],
  components: readonly C[],
  tokens: readonly T[],
  since: number,
): DesignSystemUse<C, T> {
  const used = new Set(frames.flatMap((f) => f.componentIds ?? []));
  const own = components.filter((c) => used.has(c.id));
  return {
    added: own.filter((c) => c.createdAt >= since),
    changed: own.filter((c) => c.createdAt < since && c.updatedAt >= since),
    reused: own.filter((c) => c.createdAt < since && c.updatedAt < since),
    changedTokens: tokens.filter((t) => t.updatedAt >= since),
  };
}
