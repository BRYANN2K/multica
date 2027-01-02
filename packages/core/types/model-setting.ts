/**
 * Which model the runs of a task use. One shape at every level it can be set: a
 * task, a step in one lane, a step, and an automation for its own run. The
 * closest level wins as a whole; the agent's own model and backups come last.
 */

/** One tool, model and effort; "" is the tool's own default. */
export interface ModelRow {
  provider: string;
  model: string;
  thinking_level: string;
}

/** What a run does when none of its models can run. */
export const MODEL_ENDS = ["wait", "ask", "agent"] as const;
export type ModelEnd = (typeof MODEL_ENDS)[number];

export interface ModelSetting extends ModelRow {
  /** Tried in order when a model cannot run. */
  fallbacks?: ModelRow[];
  on_exhausted?: ModelEnd;
}

/** A model that could not finish a run, and why. */
export interface ModelSwitch {
  provider: string;
  model: string;
  /** A task failure reason. */
  reason: string;
  until?: string;
}

/** What a run says about its model. */
export interface TaskRunModel {
  /** The level the setting came from: run, task, lane, step or agent. */
  source?: string;
  /** The first model the run was to try. */
  chosen?: ModelRow;
  /** The model that worked. */
  ran?: ModelRow;
  switches?: ModelSwitch[];
  /** "other" or "same" on a run that checks the code another model wrote. */
  check?: string;
  /** "old_daemon": the machine could not take the chosen model. */
  ignored?: string;
  /** When a queued run waiting for its plan starts. */
  wait_until?: string;
}

/** The models chosen for one task, by the status each was chosen on. */
export interface IssueModelSettings {
  issue_id: string;
  /** The task's current step, which a write applies to. */
  status_key: string;
  settings: Record<string, ModelSetting>;
}
