/**
 * Automations that open tasks from what their runs find. Everything is read
 * leniently (`api/automation-schemas`): the strings a server may extend stay
 * strings here.
 */

import type { ModelSetting } from "./model-setting";

/** Worst first. */
export const FINDING_SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

/** What an automation does with what it finds. */
export interface FindingPolicy {
  /** The most tasks one run opens; the rest is summed up on the run. */
  cap: number;
  /** A finding already open completes its task instead of opening another. */
  update_open: boolean;
  /** The least severity that counts as serious. */
  urgent_from: string;
  /** Whether the viewer hears of a serious finding at once. */
  notify_me: boolean;
  /** Where tasks are born; both empty for the project's workflow as it is. */
  studio_workflow_id: string;
  lane_key: string;
}

export interface FindingPolicyPatch {
  cap?: number;
  update_open?: boolean;
  urgent_from?: string;
  notify?: boolean;
  studio_workflow_id?: string;
  lane_key?: string;
}

export interface AutomationRunTask {
  issue_id: string;
  identifier: string;
  title: string;
  status: string;
  /** `opened`, `added` to an open task, or `escalated` because it got worse. */
  outcome: string;
  severity: string;
}

export interface AutomationFindingsSummary {
  reported: number;
  opened: number;
  added: number;
  over_cap: { key: string; title: string; severity: string }[];
  /** Why a task could not take the chosen road; empty when it could. */
  problem: string;
}

export interface AutomationRun {
  id: string;
  status: string;
  source: string;
  triggered_at: string;
  completed_at: string | null;
  failure_reason: string | null;
  reason_code: string | null;
  /** The run prepared a draft instead of doing the work. */
  draft: boolean;
  /** The first line its agent ended with. */
  headline: string;
  /** Null until the findings of an ended run were dealt with. */
  findings: AutomationFindingsSummary | null;
  tasks: AutomationRunTask[];
}

export interface AutomationWatch {
  policy: FindingPolicy;
  runs: AutomationRun[];
  /** The model of the automation's own runs; null follows the agent, absent on a server without it. */
  model_setting?: ModelSetting | null;
}

export interface AutomationWatchList {
  items: { autopilot_id: string; last_run: AutomationRun | null; events: AutomationAppEvent[] }[];
}

export interface AutomationRoadStep {
  status_key: string;
  holder_type: string;
  holder_id: string | null;
  /** Someone must act there. */
  person: boolean;
}

/** What a task born from an automation goes through, read from the workflow. */
export interface AutomationRoad {
  project_id: string | null;
  studios: { workflow_id: string; status_key: string }[];
  studio_workflow_id: string;
  /** Without a choice the tasks take one of the studios, not the project's own workflow. */
  proposes: boolean;
  workflow_id: string | null;
  lanes: { key: string; name: string; rule?: string; note?: string }[];
  lane_key: string;
  steps: AutomationRoadStep[];
  merges_code: boolean;
  unattended_merge_allowed: boolean;
  /** The viewer may allow merges without anyone for the project. */
  can_allow: boolean;
  /** Why a task cannot take this road; empty when it can. */
  problem: string;
}

/** Something that happens in the app and starts an automation. */
export interface AutomationAppEvent {
  /** `step_reached` or `release_merged`. */
  type: string;
  status_key?: string;
  /** Only the tasks that follow this workflow. */
  workflow_id?: string;
}

export interface CreateAutomationDraftRequest {
  words: string;
  assignee_type: "agent" | "squad";
  assignee_id: string;
  project_id?: string | null;
  timezone?: string;
}
