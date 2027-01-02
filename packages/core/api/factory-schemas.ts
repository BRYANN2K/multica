/**
 * Wire schemas of the factory endpoints. Lenient on purpose: an installed app
 * talks to newer and older servers, so a missing field takes its default and
 * an unknown enum value degrades instead of failing the response.
 */
import { z } from "zod";
import { HandoffPathSchema } from "./handoff-schemas";
import type {
  FactoryLive,
  FactorySummary,
  FactoryTask,
  FactoryTaskPage,
  FactoryTaskState,
  IssueCase,
  IssueVerdict,
  VerdictResult,
  WindowCounts,
} from "../types/factory";

const TASK_STATES: readonly FactoryTaskState[] = ["failed", "waits", "working", "queued", "idle"];

const count = z.number().int().nonnegative().default(0).catch(0);
const text = z.string().default("").catch("");

const TaskStateSchema = z.enum(["failed", "waits", "working", "queued", "idle"]).catch("idle");

const ByStateSchema = z
  .record(z.string(), z.number())
  .default({})
  .catch({})
  .transform((value) => {
    const out = {} as Record<FactoryTaskState, number>;
    for (const state of TASK_STATES) out[state] = value[state] ?? 0;
    return out;
  });

export const FactoryTaskSchema = z.object({
  id: z.string(),
  identifier: text,
  title: text,
  project_id: z.string().nullable().default(null).catch(null),
  status_key: z.string(),
  lane_key: z.string().nullable().optional().catch(undefined),
  state: TaskStateSchema,
  assignee_type: z.enum(["agent", "squad", "member"]).nullable().optional().catch(undefined),
  assignee_id: z.string().nullable().optional().catch(undefined),
  running_agent_id: z.string().nullable().optional().catch(undefined),
  entered_at: text,
  returns: count,
  path: HandoffPathSchema,
}).loose();

/** A list that drops the rows it cannot read instead of the whole response. */
function rows<T>(schema: z.ZodType) {
  return z
    .array(schema.nullable().catch(null))
    .default([])
    .catch([])
    .transform((list) => list.filter((row) => row !== null) as T[]);
}

const StepLiveSchema = z.object({
  status_key: z.string(),
  total: count,
  by_state: ByStateSchema,
  median_seconds: z.number().nullable().default(null).catch(null),
  passages: count,
  returns: count,
  agent_ids: z.array(z.string()).default([]).catch([]),
  tasks: rows<FactoryTask>(FactoryTaskSchema),
}).loose();

export const FactoryLiveSchema = z.object({
  workflow_id: z.string(),
  steps: rows(StepLiveSchema),
  lost: count,
  days: count,
  generated_at: text,
}).loose();

export const EMPTY_FACTORY_LIVE: FactoryLive = {
  workflow_id: "",
  steps: [],
  lost: 0,
  days: 0,
  generated_at: "",
};

export const FactoryTaskPageSchema = z.object({
  tasks: rows<FactoryTask>(FactoryTaskSchema),
  total: count,
  next_cursor: z.string().nullable().default(null).catch(null),
}).loose();

export const EMPTY_FACTORY_TASK_PAGE: FactoryTaskPage = { tasks: [], total: 0, next_cursor: null };

const SummarySchema = z.object({
  workflow_id: z.string(),
  steps: rows(
    z.object({ status_key: z.string(), total: count, by_state: ByStateSchema }).loose(),
  ),
  open: count,
  waits: count,
  failed: count,
  working: count,
}).loose();

export const FactorySummariesSchema = z.object({
  workflows: rows<FactorySummary>(SummarySchema),
}).loose();

export const EMPTY_FACTORY_SUMMARIES: { workflows: FactorySummary[] } = { workflows: [] };

const VerdictSchema = z.object({
  id: z.string(),
  issue_id: text,
  criterion: z.string(),
  position: count,
  result: z.enum(["pass", "fail", "unknown", "running"]).catch("unknown" as VerdictResult),
  note: text,
  status_key: text,
  author_type: z.enum(["agent", "member"]).catch("agent"),
  author_id: text,
  failures: count,
  updated_at: text,
}).loose();

// Another kind, from a newer server, is dropped: this app cannot say what it is.
const CaseSchema = VerdictSchema.extend({ kind: z.enum(["case", "annoyance"]), blocking: z.boolean().catch(false) });

/** Every line understood, but cases of a kind this app does not know. */
const WholeVerdictsSchema = z.object({
  verdicts: z.array(VerdictSchema),
  cases: z.array(z.union([CaseSchema, z.object({ kind: z.string().refine((kind) => kind !== "case" && kind !== "annoyance") })])).default([]),
});

const VerdictListsSchema = z.object({ verdicts: rows<IssueVerdict>(VerdictSchema), cases: rows<IssueCase>(CaseSchema) }).loose();

export interface IssueVerdictLists {
  verdicts: IssueVerdict[];
  cases: IssueCase[];
  /** A part of the answer was not understood: what is missing may be a failure. */
  unreadable?: boolean;
}

export const IssueVerdictsSchema = z
  .object({})
  .loose()
  .transform((raw): IssueVerdictLists => ({ ...VerdictListsSchema.parse(raw), unreadable: !WholeVerdictsSchema.safeParse(raw).success }));

/** Of an answer that is not one. A server without the route says so with `supported`. */
export const EMPTY_ISSUE_VERDICTS: IssueVerdictLists = { verdicts: [], cases: [], unreadable: true };

export const WindowCountsSchema = z.object({
  waiting: count,
  to_review: count,
  open_tasks: count,
  working: count,
}).loose();

export const EMPTY_WINDOW_COUNTS: WindowCounts = { waiting: 0, to_review: 0, open_tasks: 0, working: 0 };

export const IssueLaneSchema = z.object({
  issue_id: z.string(),
  lane_key: z.string().nullable().default(null).catch(null),
}).loose();

// ── Batch facts of task cards ───────────────────────────────────────────────

export const IssueHoldSchema = z.object({
  /** `returns_limit` today; an unknown reason still says a person is needed. */
  reason: z.string(),
  status_key: text,
  returns: count,
  max_returns: count,
  since: text,
  person_id: z.string().nullable().default(null).catch(null),
}).loose();

const CardFactsSchema = z.object({
  issue_id: z.string(),
  lane_key: z.string().nullable().default(null).catch(null),
  hold: IssueHoldSchema.nullable().default(null).catch(null),
  /** When a person last let the task go; the returns limit counts from there. */
  returns_since: z.string().nullable().default(null).catch(null),
  /** The task this one was continued from; absent against an older server. */
  source_issue_id: z.string().nullable().default(null).catch(null),
  question: z
    .object({
      comment_id: z.string(),
      title: text,
      author_type: text,
      author_id: text,
      created_at: text,
    })
    .loose()
    .nullable()
    .default(null)
    .catch(null),
  pull_requests: z
    .object({
      open: count,
      merged: count,
      total: count,
      checks_total: count,
      checks_passed: count,
      checks_failed: count,
      checks_running: count,
      failed_check_names: z.array(z.string()).default([]).catch([]),
      merged_at: z.string().nullable().default(null).catch(null),
    })
    .loose()
    .nullable()
    .default(null)
    .catch(null),
  verdicts: z
    .object({ total: count, pass: count, fail: count })
    .loose()
    .nullable()
    .default(null)
    .catch(null),
  run: z
    .object({
      state: TaskStateSchema,
      agent_id: z.string().nullable().default(null).catch(null),
      since: text,
    })
    .loose()
    .nullable()
    .default(null)
    .catch(null),
}).loose();

export type IssueHold = z.infer<typeof IssueHoldSchema>;
export type IssueCardFacts = z.infer<typeof CardFactsSchema>;

export const IssueCardFactsResponseSchema = z.object({
  facts: rows<IssueCardFacts>(CardFactsSchema),
}).loose();

export const EMPTY_ISSUE_CARD_FACTS: { facts: IssueCardFacts[] } = { facts: [] };
