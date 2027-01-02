import type { FactoryDraftStatus, FactoryStep, WorkflowLane, WorkflowZone, VerdictResult, FactoryTaskState } from "../types/factory";
import type { StartingPoint } from "../types/starting-point";
import type { ContractField } from "../types/handoff";

/** What an editor saves as a draft. Every field replaces the stored one. */
export interface FactoryDraftInput {
  name: string;
  description: string;
  /** A step with `new_status` names a status that publishing creates. */
  steps: (FactoryStep & { new_status?: FactoryDraftStatus })[];
  lanes?: WorkflowLane[];
  zones?: WorkflowZone[];
  default_lane_key?: string;
  merged_status_key?: string;
  released_status_key?: string;
  starting_points?: StartingPoint[];
  /** Left out: publishing keeps what the workflow has. */
  handed_status_key?: string;
  contract_fields?: ContractField[];
  /** The workflow `version` the draft was made from. */
  base_version?: string;
}

/** `current` is the `updated_at` of the draft the editor last read or wrote. */
export interface DraftStamp {
  current: string;
}

export interface IssueVerdictInput {
  /** The criterion as written in the task; it identifies the verdict. */
  criterion: string;
  position?: number;
  result: VerdictResult;
  note?: string;
}

export interface FactoryLiveParams {
  projectId?: string | null;
  /** Window of the passage figures, in days; the server's default when omitted. */
  days?: number;
  /** How many tasks each step lists; the server's default when omitted. */
  perStep?: number;
}

export interface FactoryTaskFilters {
  statusKey?: string;
  /** Tasks assigned to this agent, or with a run of its in progress. */
  agentId?: string;
  /** Tasks that take this lane; unsorted ones take the default lane. */
  laneKey?: string;
  state?: FactoryTaskState;
  projectId?: string | null;
  /** Part of a title or an identifier. */
  q?: string;
  limit?: number;
}
