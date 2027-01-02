/**
 * Wire schemas of the links between tasks and of a project's versions. Lenient
 * like the factory's: a missing field takes its default and a row that cannot
 * be read is dropped instead of the whole response.
 */
import { z } from "zod";
import { IssueSchema } from "./schemas";
import type {
  HandoffIssueRef,
  HandoffLink,
  HandoffPathNode,
  IssueHandoffs,
  IssueVersion,
  PassedIssue,
  ProjectVersion,
  ProjectVersions,
  ReleaseRoad,
  VersionArrival,
  VersionPull,
  VersionRepository,
  VersionWaiting,
} from "../types/handoff";

const text = z.string().default("").catch("");
const nullableText = z.string().nullable().default(null).catch(null);
const flag = z.boolean().default(false).catch(false);

function rows<T>(schema: z.ZodType) {
  return z
    .array(schema.nullable().catch(null))
    .default([])
    .catch([])
    .transform((list) => list.filter((row) => row !== null) as T[]);
}

const issueRef = {
  id: z.string(),
  identifier: text,
  title: text,
  status: text,
  project_id: nullableText,
  workflow_id: nullableText,
};
const IssueRefSchema = z.object(issueRef).loose();

/** The path a task's card carries; empty for a task never passed on. */
export const HandoffPathSchema = rows<HandoffPathNode>(
  z.object({
    ...issueRef,
    relation: z.enum(["before", "self", "after"]),
    kind: z.string().optional().catch(undefined),
  }).loose(),
);

const StudioSchema = z
  .object({
    workflow_id: z.string(),
    step_key: z.string().optional().catch(undefined),
    name: z.string().optional().catch(undefined),
    workflow_name: z.string().optional().catch(undefined),
  })
  .loose()
  .nullable()
  .default(null)
  .catch(null);

const ContractSchema = z
  .object({
    schema_version: z.number().default(1).catch(1),
    criteria: rows(
      z.object({
        number: z.string(),
        text: text,
        result: z.enum(["pass", "fail", "unknown"]).optional().catch(undefined),
      }).loose(),
    ),
    decided: rows<string>(z.string()),
    links: rows(z.object({ label: text, url: z.string() }).loose()),
    fields: rows(z.object({ key: z.string(), name: text, value: text }).loose()),
    not_checked: rows<string>(z.string()),
    contested: rows(z.object({ section: text, by: text, text: text }).loose()),
  })
  .loose()
  .nullable()
  .default(null)
  .catch(null);

const LinkSchema = z.object({
  id: z.string(),
  kind: text,
  source_issue_id: nullableText,
  target_issue_id: z.string(),
  source: IssueRefSchema.nullable().default(null).catch(null),
  target: IssueRefSchema,
  from_studio: StudioSchema,
  to_studio: StudioSchema,
  actor_type: text,
  actor_id: nullableText,
  created_at: text,
  question: z.string().optional().catch(undefined),
  contract: ContractSchema,
}).loose();

export const IssueHandoffsSchema = z.object({
  issue_id: text,
  came_from: rows<HandoffLink>(LinkSchema),
  came_out: rows<HandoffLink>(LinkSchema),
  path: HandoffPathSchema,
}).loose();

export const PassedIssuesSchema = z
  .object({ issues: rows<PassedIssue>(z.object({ ...issueRef, passed_from: nullableText }).loose()) })
  .loose();

export const EMPTY_ISSUE_HANDOFFS: IssueHandoffs = { issue_id: "", came_from: [], came_out: [], path: [] };

const result = { created: flag, issue: IssueSchema, link: LinkSchema };

export const HandoffResultSchema = z.object(result).loose();

export const AskBackResultSchema = z.object({ ...result, reopened: flag, waiting: flag }).loose();

// Strict on the list: a result that cannot be read must not look like a
// finding that made no task.
export const FindingResultsSchema = z.object({
  results: z.array(z.object({ ...result, key: z.string() }).loose()),
}).loose();

export const ReleaseRoadSchema = z.object({
  key: z.string(),
  name: z.string().optional().catch(undefined),
  advised: z.boolean().optional().catch(undefined),
  lane_key: z.string().optional().catch(undefined),
  branches: z.array(
    z.object({
      branch: z.string(),
      step: z.string().optional().catch(undefined),
      optional: z.boolean().optional().catch(undefined),
    }).loose(),
  ),
}).loose();

const PullSchema = z.object({ number: z.number(), title: text, url: text, merged_at: text }).loose();
const pulls = rows<VersionPull>(PullSchema);
const numbers = rows<number>(z.number());

const ArrivalSchema = z.object({
  branch: z.string(),
  pr_number: z.number(),
  merged_at: text,
  skipped_branches: rows<string>(z.string()),
  reverted_by_number: z.number().nullable().default(null).catch(null),
  version_id: nullableText,
}).loose();

const VersionSchema = z.object({
  id: z.string(),
  project_id: text,
  issue: IssueRefSchema.nullable().default(null).catch(null),
  repository: text,
  road: ReleaseRoadSchema.catch({ key: "", branches: [] }),
  origin: text,
  released_at: nullableText,
  created_at: text,
  arrivals: rows<VersionArrival>(ArrivalSchema),
  tasks: rows<ProjectVersion["tasks"][number]>(z.object({ issue: IssueRefSchema, pull_requests: numbers }).loose()),
  pull_requests: pulls,
  other_pull_requests: pulls,
  reverted: pulls,
  since: nullableText,
  until: nullableText,
}).loose();

const RepositorySchema = z.object({
  repository: z.string(),
  resource_id: text,
  roads: rows<ReleaseRoad>(ReleaseRoadSchema),
  branches: rows<VersionRepository["branches"][number]>(
    z.object({ branch: z.string(), last_arrival: ArrivalSchema.nullable().default(null).catch(null) }).loose(),
  ),
  waiting: rows<VersionWaiting>(
    z.object({
      road_key: z.string(),
      from: text,
      to: text,
      since: nullableText,
      pull_requests: pulls,
      reverted: pulls,
      tasks: rows<HandoffIssueRef>(IssueRefSchema),
    }).loose(),
  ),
  open_version: VersionSchema.nullable().default(null).catch(null),
  other_arrivals: rows<VersionArrival>(ArrivalSchema),
}).loose();

export const ProjectVersionsSchema = z.object({
  version_workflow_id: nullableText,
  reopen_forbidden: flag,
  repositories: rows<VersionRepository>(RepositorySchema),
  versions: rows<ProjectVersion>(VersionSchema),
}).loose();

export const EMPTY_PROJECT_VERSIONS: ProjectVersions = {
  version_workflow_id: null,
  reopen_forbidden: false,
  repositories: [],
  versions: [],
};

export const PrepareVersionResultSchema = z.object({ created: flag, issue: IssueSchema, version: VersionSchema }).loose();

export const IssueVersionSchema = z.object({
  version: VersionSchema.nullable().default(null).catch(null),
  included_in: rows<HandoffIssueRef>(IssueRefSchema),
}).loose();

export const EMPTY_ISSUE_VERSION: IssueVersion = { version: null, included_in: [] };
