import type { FactoryStep, WorkflowLane, WorkflowZone, VerdictResult, FactoryTaskState } from "../types/factory";

/** What an editor saves as a draft. Every field replaces the stored one. */
export interface FactoryDraftInput {
  name: string;
  description: string;
  steps: FactoryStep[];
  lanes?: WorkflowLane[];
  zones?: WorkflowZone[];
  default_lane_key?: string;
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
  state?: FactoryTaskState;
  projectId?: string | null;
  /** Tasks this agent is running or assigned to. */
  agentId?: string;
  /** Tasks in this lane, counting those that take it by default. */
  laneKey?: string;
  /** Part of a title or an identifier. */
  q?: string;
  limit?: number;
}
