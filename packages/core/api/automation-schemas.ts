/**
 * Wire schemas of the automations page. Lenient on purpose: a field that is
 * missing or malformed takes its default, and a row that cannot be read is
 * dropped instead of the whole answer.
 */
import { z } from "zod";
import { ModelSettingSchema } from "./schemas";
import type {
  AutomationRoad,
  AutomationRun,
  AutomationWatch,
  AutomationWatchList,
  FindingPolicy,
} from "../types/automation";

const text = z.string().default("").catch("");
const maybe = z.string().nullable().default(null).catch(null);
const flag = (value: boolean) => z.boolean().default(value).catch(value);
const count = z.number().int().nonnegative().default(0).catch(0);

function rows<T>(schema: z.ZodType) {
  return z
    .array(schema.nullable().catch(null))
    .default([])
    .catch([])
    .transform((list) => list.filter((row) => row !== null) as T[]);
}

export const DEFAULT_FINDING_POLICY: FindingPolicy = {
  cap: 3,
  update_open: true,
  urgent_from: "high",
  notify_me: false,
  studio_workflow_id: "",
  lane_key: "",
};

const PolicySchema = z.object({
  cap: z.number().int().positive().default(DEFAULT_FINDING_POLICY.cap).catch(DEFAULT_FINDING_POLICY.cap),
  update_open: flag(true),
  urgent_from: z.string().default(DEFAULT_FINDING_POLICY.urgent_from).catch(DEFAULT_FINDING_POLICY.urgent_from),
  notify_me: flag(false),
  studio_workflow_id: text,
  lane_key: text,
}).loose();

const TaskSchema = z.object({
  issue_id: z.string(),
  identifier: text,
  title: text,
  status: text,
  outcome: text,
  severity: text,
}).loose();

const FindingsSchema = z.object({
  // Read strictly: a summary without it is no summary, and never "nothing found".
  reported: z.number().int().nonnegative(),
  opened: count,
  added: count,
  over_cap: rows(z.object({ key: text, title: z.string(), severity: text }).loose()),
  problem: text,
}).loose();

const RunSchema = z.object({
  id: z.string(),
  // Never read as done: a status that cannot be read is a failure to read.
  status: z.string().default("unknown").catch("unknown"),
  source: text,
  triggered_at: text,
  completed_at: maybe,
  failure_reason: maybe,
  reason_code: maybe,
  draft: flag(false),
  headline: text,
  findings: FindingsSchema.nullable().default(null).catch(null),
  tasks: rows(TaskSchema),
}).loose();

export const AutomationWatchSchema = z.object({
  policy: PolicySchema.default(() => ({ ...DEFAULT_FINDING_POLICY })).catch(() => ({ ...DEFAULT_FINDING_POLICY })),
  runs: rows<AutomationRun>(RunSchema),
  // Left absent when unreadable, so that nothing overwrites what is stored.
  model_setting: ModelSettingSchema.nullable().optional().catch(undefined),
}).loose();

export const EMPTY_AUTOMATION_WATCH: AutomationWatch = { policy: DEFAULT_FINDING_POLICY, runs: [] };

export const AutomationWatchListSchema = z.object({
  items: rows(
    z.object({
      autopilot_id: z.string(),
      last_run: RunSchema.nullable().default(null).catch(null),
      events: rows(
        z.object({
          type: z.string(),
          status_key: z.string().optional().catch(undefined),
          workflow_id: z.string().optional().catch(undefined),
        }).loose(),
      ),
    }).loose(),
  ),
}).loose();

export const EMPTY_AUTOMATION_WATCH_LIST: AutomationWatchList = { items: [] };

export const FindingPolicyResponseSchema = z.object({ policy: PolicySchema }).loose();

export const AutomationModelResponseSchema = z.object({
  model_setting: ModelSettingSchema.nullable().default(null).catch(null),
}).loose();

export const AutomationRoadSchema = z.object({
  project_id: maybe,
  studios: rows(z.object({ workflow_id: z.string(), status_key: z.string() }).loose()),
  studio_workflow_id: text,
  proposes: flag(false),
  workflow_id: maybe,
  lanes: rows(z.object({ key: z.string(), name: text, rule: z.string().optional().catch(undefined), note: z.string().optional().catch(undefined) }).loose()),
  lane_key: text,
  steps: rows(z.object({ status_key: z.string(), holder_type: text, holder_id: maybe, person: flag(false) }).loose()),
  merges_code: flag(false),
  unattended_merge_allowed: flag(false),
  can_allow: flag(false),
  problem: text,
}).loose();

export const EMPTY_AUTOMATION_ROAD: AutomationRoad = {
  project_id: null,
  studios: [],
  studio_workflow_id: "",
  proposes: false,
  workflow_id: null,
  lanes: [],
  lane_key: "",
  steps: [],
  merges_code: false,
  unattended_merge_allowed: false,
  can_allow: false,
  problem: "",
};

export const AutomationDraftSchema = z.object({
  autopilot: z.object({ id: z.string() }).loose(),
  // Absent when the agent could not start: the draft is there all the same.
  run: z.object({ id: text, status: text }).loose().nullable().optional().catch(undefined),
}).loose();
