import type { Issue } from "./issue";

/**
 * Tasks passed from one studio of a project to another, questions sent back,
 * tasks born from findings, and the versions of a project's repositories.
 */

/** A studio as a link recorded it. Only its workflow is sure to be named. */
export interface StudioRef {
  workflow_id: string;
  /** Step of the pipeline; absent for a workflow that is not a studio any more. */
  step_key?: string;
  name?: string;
  workflow_name?: string;
}

/** A free field a workflow names for the contract of the tasks it passes on. */
export interface ContractField {
  key: string;
  name: string;
  /** What fills it before anyone writes: `screens`, those approved on the design canvas. */
  source?: string;
}

export interface ContractCriterion {
  /** As the workspace writes it; kept from one studio to the next. */
  number: string;
  text: string;
  result?: "pass" | "fail" | "unknown";
}

export interface ContractLink {
  label: string;
  url: string;
}

/** What a task left its studio with, kept as it was then. */
export interface HandoffContract {
  schema_version: number;
  criteria: ContractCriterion[];
  decided: string[];
  links: ContractLink[];
  fields: (ContractField & { value: string })[];
  not_checked: string[];
  /** What was still contested in the dossier when the task left; the server reads it there. */
  contested: { section: string; by: string; text: string }[];
}

export interface HandoffContractInput {
  /** Left out: the criteria the task received itself. */
  criteria?: ContractCriterion[];
  decided?: string[];
  links?: ContractLink[];
  /** By the `key` of the workflow's contract fields. */
  fields?: Record<string, string>;
  not_checked?: string[];
}

export interface HandoffIssueRef {
  id: string;
  identifier: string;
  title: string;
  status: string;
  project_id: string | null;
  /** The workflow the task follows, which names its studio. */
  workflow_id: string | null;
}

/** `passed`, `finding`, `question` or `version`; a newer server may send more. */
export type HandoffKind = string;

export interface HandoffLink {
  id: string;
  kind: HandoffKind;
  /** Null once the source is deleted. */
  source_issue_id: string | null;
  target_issue_id: string;
  source: HandoffIssueRef | null;
  target: HandoffIssueRef;
  from_studio: StudioRef | null;
  to_studio: StudioRef | null;
  actor_type: string;
  actor_id: string | null;
  created_at: string;
  question?: string;
  contract: HandoffContract | null;
}

/** A task on the path of another, the task itself among them. */
export interface HandoffPathNode extends HandoffIssueRef {
  relation: "before" | "self" | "after";
  /** The link that puts it on the path; absent for the task itself. */
  kind?: HandoffKind;
}

/** A task of a line passed from studio to studio. */
export interface PassedIssue extends HandoffIssueRef {
  /** Null for the first of its line. */
  passed_from: string | null;
}

/** `GET /api/issues/{id}/handoffs` */
export interface IssueHandoffs {
  issue_id: string;
  came_from: HandoffLink[];
  came_out: HandoffLink[];
  path: HandoffPathNode[];
}

/** `POST /api/issues/{id}/handoffs` */
export interface PassIssueInput {
  /** The studio to pass to. */
  workflow_id: string;
  title?: string;
  description?: string;
  priority?: string;
  lane_key?: string;
  contract?: HandoffContractInput;
}

export interface HandoffResult {
  /** False when the same act was done before: the same task is answered. */
  created: boolean;
  issue: Issue;
  link: HandoffLink;
}

export interface FindingInput {
  /** Names the finding: the same key gives the same task. */
  key: string;
  workflow_id: string;
  title: string;
  description?: string;
  priority?: string;
  lane_key?: string;
  contract?: HandoffContractInput;
}

export interface FindingResult extends HandoffResult {
  key: string;
}

export interface AskBackInput {
  question: string;
  /** An earlier task of the path; the one this task came from when left out. */
  issue_id?: string;
}

export interface AskBackResult extends HandoffResult {
  /** The task asked was finished and is open again. */
  reopened: boolean;
  /** The asking task now waits for the one asked. */
  waiting: boolean;
}

/** One branch of a road. The first is where the work gathers. */
export interface ReleaseRoadBranch {
  branch: string;
  /** What people call arriving there, such as prod; absent: the branch. */
  name?: string;
  /** Status the version's task takes on arrival; absent moves nothing. */
  step?: string;
  optional?: boolean;
}

export interface ReleaseRoad {
  key: string;
  /** Absent: show its branches. */
  name?: string;
  advised?: boolean;
  /** Lane a version on this road takes in its workflow. */
  lane_key?: string;
  branches: ReleaseRoadBranch[];
}

export interface VersionPull {
  number: number;
  title: string;
  url: string;
  merged_at: string;
}

export interface VersionArrival {
  branch: string;
  pr_number: number;
  merged_at: string;
  /** Branches of the road that could not be skipped and were. */
  skipped_branches: string[];
  reverted_by_number: number | null;
  version_id: string | null;
}

export interface ProjectVersion {
  id: string;
  project_id: string;
  /** Null when the task is gone or not visible. */
  issue: HandoffIssueRef | null;
  /** owner/name, in lower case. */
  repository: string;
  /** As configured when the version was made. */
  road: ReleaseRoad;
  /** `prepared`, `arrival`, `hotfix` or `card`. */
  origin: string;
  released_at: string | null;
  created_at: string;
  arrivals: VersionArrival[];
  tasks: { issue: HandoffIssueRef; pull_requests: number[] }[];
  pull_requests: VersionPull[];
  /** Pull requests linked to no task. */
  other_pull_requests: VersionPull[];
  reverted: VersionPull[];
  since: string | null;
  until: string | null;
}

/** How far the first branch of a road is ahead of its end. */
export interface VersionWaiting {
  road_key: string;
  from: string;
  to: string;
  since: string | null;
  pull_requests: VersionPull[];
  reverted: VersionPull[];
  tasks: HandoffIssueRef[];
}

export interface VersionRepository {
  repository: string;
  resource_id: string;
  roads: ReleaseRoad[];
  branches: { branch: string; last_arrival: VersionArrival | null }[];
  /** One per road, in the order of `roads`. */
  waiting: VersionWaiting[];
  open_version: ProjectVersion | null;
  /** Arrivals no version takes. */
  other_arrivals: VersionArrival[];
}

/** `GET /api/projects/{id}/versions` */
export interface ProjectVersions {
  version_workflow_id: string | null;
  reopen_forbidden: boolean;
  repositories: VersionRepository[];
  versions: ProjectVersion[];
}

/** `POST /api/projects/{id}/versions` */
export interface PrepareVersionInput {
  /** owner/name; needed when several repositories name roads. */
  repository?: string;
  /** The advised road when left out. */
  road_key?: string;
  title?: string;
  description?: string;
}

export interface PrepareVersionResult {
  created: boolean;
  issue: Issue;
  version: ProjectVersion;
}

/** `GET /api/issues/{id}/version` */
export interface IssueVersion {
  /** The version this task is. */
  version: ProjectVersion | null;
  /** The versions that take this task. */
  included_in: HandoffIssueRef[];
}

/** `PUT /api/projects/{id}/delivery`. A field left out is kept. */
export interface ProjectDeliveryInput {
  version_workflow_id?: string | null;
  reopen_forbidden?: boolean;
}
