/**
 * What the centre of a studio shows while a task is on a step: the step's
 * `view` setting. Kinds are named for what they show, never for a step.
 */
export const STEP_VIEWS = ["document", "changes", "criteria", "preview", "review", "release", "dossier", "canvas"] as const;

export type StepView = (typeof STEP_VIEWS)[number];

export const isStepView = (value: string | undefined): value is StepView =>
  (STEP_VIEWS as readonly string[]).includes(value ?? "");

/** Whether a step comes after the live design canvas, among the steps the task takes. */
export function followsCanvas(steps: readonly { status_key: string; view?: string }[], stepKey: string): boolean {
  return steps.slice(0, Math.max(0, steps.findIndex((step) => step.status_key === stepKey))).some((step) => step.view === "canvas");
}

/**
 * The view a step opens with. A kind this build does not know, from a newer
 * server, is the document.
 *
 * Without a setting the task's own data says it: an open pull request means
 * its review, and a description laid out as a dossier is shown as one. A step
 * looked at after the fact skips the first, since that says what is true now,
 * not then.
 */
export function stepView(
  setting: string | undefined,
  task: { openPull: boolean; past?: boolean; dossier?: boolean },
): StepView {
  if (setting) return isStepView(setting) ? setting : "document";
  if (task.openPull && !task.past) return "review";
  return task.dossier ? "dossier" : "document";
}
