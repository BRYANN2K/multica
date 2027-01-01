/**
 * What the centre of a studio shows while a task is on a step: the step's
 * `view` setting. Kinds are named for what they show, never for a step.
 */
export const STEP_VIEWS = ["document", "changes", "criteria", "preview", "review", "release", "dossier"] as const;

export type StepView = (typeof STEP_VIEWS)[number];

export const isStepView = (value: string | undefined): value is StepView =>
  (STEP_VIEWS as readonly string[]).includes(value ?? "");

/**
 * The view a step opens with. A kind this build does not know, from a newer
 * server, is the document.
 *
 * Without a setting there is one rule, on one line of the task's own data: an
 * open pull request on the task means its review. A step looked at after the
 * fact has no such rule, since that line says what is true now, not then.
 */
export function stepView(
  setting: string | undefined,
  task: { openPull: boolean; past?: boolean },
): StepView {
  if (setting) return isStepView(setting) ? setting : "document";
  return task.openPull && !task.past ? "review" : "document";
}
