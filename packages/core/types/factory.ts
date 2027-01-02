import type { IssueStatusCategory, IssueStatusIcon } from "./issue-status";
import type { StartingPoint } from "./starting-point";
import type { ContractField, HandoffPathNode } from "./handoff";
import type { IssueWorkflow, IssueWorkflowHandlerType, IssueWorkflowStep } from "./issue-workflow";
import type { ModelSetting } from "./model-setting";

/**
 * The factory: a workflow drawn as a map where the work moves. Everything here
 * is optional on the wire, so an older server or app keeps working: a workflow
 * without lanes, zones, checks or limits is an ordinary list of steps.
 */

/** A path through a workflow. A task follows one; steps can be skipped by lane. */
export interface WorkflowLane {
  /** Stable, unique in the workflow, never shown. */
  key: string;
  name: string;
  /** One of the workspace's status colors. */
  color?: string;
  /** Plain words that say when a task takes this lane; given to the agent that sorts. */
  rule?: string;
  /** The same said to people, in their language. Absent: they read the rule. */
  note?: string;
  /** One or two characters that stand for it. Absent: taken from the name. */
  letter?: string;
  /** The lane of what automations find; at most one a workflow. */
  upkeep?: boolean;
}

/** A named group of consecutive steps, drawn as one block. */
export interface WorkflowZone {
  key: string;
  name: string;
  note?: string;
}

/** What must be true before a step hands the task on by itself. */
export type WorkflowGate = "none" | "checks";

export interface FactoryStepFields {
  /**
   * What the step is called and drawn with inside its workflow. Absent: the name
   * and icon of its status, which lists outside the workflow always show. Read
   * them through `core/factory/step-name`.
   */
  name?: string;
  icon?: string;
  /** Zone the step belongs to. Absent: the step stands alone. */
  zone_key?: string;
  /** Lanes that go through the step. Absent or empty: all of them. */
  lane_keys?: string[];
  /** `checks`: the task moves on when its pull request checks pass, and goes back when they fail. */
  gate?: WorkflowGate;
  /** How many times a task may come back to this step before a person is asked. Absent: no limit. */
  max_returns?: number;
  /** Workflow that sub-tasks created during this step follow, instead of the project's. */
  child_workflow_id?: string;
  /**
   * What the centre of a studio shows on this step (`core/factory/step-view`).
   * A string, not the known kinds: a newer server's kind is kept on save.
   * Absent or empty: the document, or the review of an open pull request.
   */
  view?: string;
  /** The model of the step's runs; see `types/model-setting`. */
  model_setting?: ModelSetting;
  /** The model of its runs on one lane, by lane key. */
  lane_models?: Record<string, ModelSetting>;
  /** "write" or "check": what the step does with the code. */
  code_role?: string;
  /**
   * Only tasks sent there stop at the step. Absent or false on a step a person
   * handles: an agent cannot take a task past it (`waits_for_person`).
   */
  optional?: boolean;
  /** When a task stops at an optional step, in a few words for people. */
  condition?: string;
  /** Ready-made messages to the step's agent, offered above the chat box. */
  replies?: string[];
}

export type FactoryStep = IssueWorkflowStep & FactoryStepFields;

export interface FactoryFields {
  lanes?: WorkflowLane[];
  zones?: WorkflowZone[];
  /** Lane of a task nobody sorted yet. Absent: the first lane. */
  default_lane_key?: string;
  /** Checking steps run on another model than the one that wrote the code. */
  verify_other_model?: boolean;
  /** Step a task enters once its pull requests are merged. Empty: the workspace's own setting. */
  merged_status_key?: string;
  /** Step for a merge into the branch its project publishes from, before the other one. */
  released_status_key?: string;
  /** How a task of the workflow can begin. Absent: a plain message box. */
  starting_points?: StartingPoint[];
  /** Status a task passed on to another studio takes. Empty: it stays where it is. */
  handed_status_key?: string;
  /** Free fields of the contract a task leaves with. */
  contract_fields?: ContractField[];
  /** Edits that are saved but not in use yet; null or absent when there are none. */
  draft?: FactoryDraft | null;
}

/** A status the workspace does not have yet, held by a draft step. */
export interface FactoryDraftStatus {
  name: string;
  category?: IssueStatusCategory;
  color?: string;
  icon?: string;
}

export interface FactoryDraft {
  name: string;
  description: string;
  /** A step with `new_status` names a status that publishing creates. */
  steps: (FactoryStep & { new_status?: FactoryDraftStatus })[];
  lanes?: WorkflowLane[];
  zones?: WorkflowZone[];
  default_lane_key?: string;
  merged_status_key?: string;
  released_status_key?: string;
  /** Absent: publishing keeps the published ones. */
  starting_points?: StartingPoint[];
  /** Absent in a draft that does not change them; publishing then keeps them. */
  handed_status_key?: string;
  contract_fields?: ContractField[];
  /** The workflow `version` the draft was made from. */
  base_version?: string;
  updated_at: string;
  updated_by: string | null;
}

export type FactoryWorkflow = Omit<IssueWorkflow, "steps"> & { steps: FactoryStep[] } & FactoryFields;

/** How a task stands in its step. Exactly one, in this order of priority. */
export type FactoryTaskState = "failed" | "waits" | "working" | "queued" | "idle";

export interface FactoryTask {
  id: string;
  identifier: string;
  title: string;
  project_id: string | null;
  status_key: string;
  lane_key?: string | null;
  state: FactoryTaskState;
  assignee_type?: "agent" | "squad" | "member" | null;
  assignee_id?: string | null;
  /** Agent whose run is active now. */
  running_agent_id?: string | null;
  /** When the task entered the step. */
  entered_at: string;
  /** Times it came back to this step. */
  returns: number;
  /** The tasks it came from and those that came out of it, itself among them; empty or absent for one never passed on. */
  path?: HandoffPathNode[];
}

export interface FactoryStepLive {
  status_key: string;
  /** Every task on the step, by state; the sum of the states is `total`. */
  total: number;
  by_state: Record<FactoryTaskState, number>;
  /** Median seconds spent on the step over the window; null without enough passages. */
  median_seconds: number | null;
  /** Passages and returns over the window. */
  passages: number;
  returns: number;
  /** Agents working on the step now. */
  agent_ids: string[];
  /** The tasks that need eyes first: failed, waits, working, queued, idle, then oldest. */
  tasks: FactoryTask[];
}

/** `GET /api/issue-workflows/{id}/live?project_id=&days=&per_step=` */
export interface FactoryLive {
  workflow_id: string;
  steps: FactoryStepLive[];
  /** Tasks on a status the workflow does not list. */
  lost: number;
  days: number;
  generated_at: string;
}

/** `GET /api/issue-workflows/{id}/tasks?status_key=&state=&project_id=&q=&cursor=&limit=` */
export interface FactoryTaskPage {
  tasks: FactoryTask[];
  total: number;
  next_cursor: string | null;
}

/** `GET /api/issue-workflows/live` : one line per workflow, for the list of factories. */
export interface FactorySummary {
  workflow_id: string;
  steps: { status_key: string; total: number; by_state: Record<FactoryTaskState, number> }[];
  open: number;
  waits: number;
  failed: number;
  working: number;
}

/** `running`: somebody is checking it now. */
export type VerdictResult = "pass" | "fail" | "unknown" | "running";

/** A criterion checked on a task. `GET|PUT /api/issues/{id}/verdicts` */
export interface IssueVerdict {
  id: string;
  issue_id: string;
  /** The criterion as written in the task. */
  criterion: string;
  position: number;
  result: VerdictResult;
  note: string;
  status_key: string;
  author_type: "agent" | "member";
  author_id: string;
  /** Failures in a row on this criterion. */
  failures: number;
  updated_at: string;
}

/**
 * Tried beyond the criteria, or what works and bothers whoever uses it. The
 * same list as the verdicts, apart from them.
 */
export interface IssueCase extends IssueVerdict {
  kind: "case" | "annoyance";
  /** The task cannot go on with this failure. */
  blocking: boolean;
}

/** Counts of the mode switch. `GET /api/window/counts` */
export interface WindowCounts {
  /** Decisions that wait for the caller. */
  waiting: number;
  /** Open pull requests of the caller's tasks that wait for a review. */
  to_review: number;
  open_tasks: number;
  working: number;
}

/** Who a handler type stands for on the map. */
export type FactoryHandlerType = IssueWorkflowHandlerType;
export type FactoryIcon = IssueStatusIcon;
