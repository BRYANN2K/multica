// Passing a task on between the studios of a project, and the versions a
// project releases. Shapes as the server answers them.

import type { Issue } from "../types";
import type { ReleaseRoad } from "./roads";

/** "passed", "finding", "question" or "version"; a newer server may say more. */
export type LinkKind = string;

export interface LinkIssue {
  id: string;
  identifier: string;
  title: string;
  status: string;
  project_id: string | null;
  /** The workflow the task follows, which names its studio. */
  workflow_id: string | null;
}

/** A studio as a link recorded it when the task left. */
export interface LinkStudio {
  workflow_id: string;
  step_key?: string;
  name?: string;
  workflow_name?: string;
}

export interface ContractCriterion {
  number: string;
  text: string;
  /** "pass", "fail", "unknown" or nothing. */
  result?: string;
}

export interface Contract {
  schema_version: number;
  criteria: ContractCriterion[];
  decided: string[];
  links: { label: string; url: string }[];
  fields: { key: string; name: string; value: string }[];
  not_checked: string[];
}

/** Criteria left out are the ones the task received; fields are keyed as its workflow names them. */
export interface ContractInput {
  criteria?: ContractCriterion[];
  decided?: string[];
  links?: { label: string; url: string }[];
  fields?: Record<string, string>;
  not_checked?: string[];
}

export interface IssueLink {
  id: string;
  kind: LinkKind;
  /** Null once the source is deleted. */
  source: LinkIssue | null;
  target: LinkIssue;
  from_studio: LinkStudio | null;
  to_studio: LinkStudio | null;
  actor_type: string;
  actor_id: string | null;
  created_at: string;
  question?: string;
  contract: Contract | null;
}

export interface PathTask extends LinkIssue {
  relation: "before" | "self" | "after";
  kind?: LinkKind;
}

export interface IssueLinks {
  /** False on a server that knows no links: nothing is offered then. */
  supported: boolean;
  came_from: IssueLink[];
  came_out: IssueLink[];
  path: PathTask[];
}

export interface PassInput {
  workflow_id: string;
  title?: string;
  lane_key?: string;
  contract?: ContractInput;
}

export interface PassResult {
  /** False when this had already been done: the task it made then is returned. */
  created: boolean;
  issue: Issue;
  link: IssueLink;
}

export interface AskBackInput {
  question: string;
  /** An earlier task of the path; the one it came from by default. */
  issue_id?: string;
}

export interface AskBackResult extends PassResult {
  /** The task asked was finished and is open again. */
  reopened: boolean;
  /** The asking task now waits for the one asked. */
  waiting: boolean;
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
  /** Branches of the road it jumped over that could not be skipped. */
  skipped_branches: string[];
  reverted_by_number: number | null;
  /** Null for an arrival no version takes. */
  version_id: string | null;
}

export interface VersionTask {
  issue: LinkIssue;
  pull_requests: number[];
}

export interface ProjectVersion {
  id: string;
  project_id: string;
  issue: LinkIssue | null;
  /** owner/name, lowercase. */
  repository: string;
  /** The road as it was configured when the version was made. */
  road: ReleaseRoad;
  /** "prepared", "arrival", "hotfix" or "card". */
  origin: string;
  released_at: string | null;
  created_at: string;
  arrivals: VersionArrival[];
  tasks: VersionTask[];
  pull_requests: VersionPull[];
  /** Those linked to no task. */
  other_pull_requests: VersionPull[];
  reverted: VersionPull[];
  since: string | null;
  until: string | null;
}

/** What the first branch of a road holds that its end has not received. */
export interface VersionWaiting {
  road_key: string;
  from: string;
  to: string;
  since: string | null;
  pull_requests: VersionPull[];
  reverted: VersionPull[];
  tasks: LinkIssue[];
}

export interface VersionRepository {
  repository: string;
  resource_id: string;
  roads: ReleaseRoad[];
  branches: { branch: string; last_arrival: VersionArrival | null }[];
  waiting: VersionWaiting[];
  open_version: ProjectVersion | null;
  /** Arrivals no version takes, newest first. */
  other_arrivals: VersionArrival[];
}

export interface ProjectVersions {
  /** False on a server that knows no versions: nothing is offered then. */
  supported: boolean;
  /** The studio a version's task is made in; null is the project's own workflow. */
  version_workflow_id: string | null;
  reopen_forbidden: boolean;
  repositories: VersionRepository[];
  versions: ProjectVersion[];
}

export interface IssueVersion {
  supported: boolean;
  /** The version this task is. */
  version: ProjectVersion | null;
  /** The version tasks that take it. */
  included_in: LinkIssue[];
}

export interface PrepareVersionInput {
  repository?: string;
  road_key?: string;
  title?: string;
}

export interface PrepareVersionResult {
  /** False when the version of that road was already open. */
  created: boolean;
  issue: Issue;
  version: ProjectVersion;
}

/** A field left out is kept. */
export interface DeliverySettings {
  version_workflow_id?: string | null;
  reopen_forbidden?: boolean;
}
