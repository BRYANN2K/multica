// The one door from these screens to the server's passing, links and versions.
// Nothing else in the app calls those endpoints.

import type {
  AskBackInput,
  AskBackResult,
  DeliverySettings,
  IssueLinks,
  IssueVersion,
  PassInput,
  PassResult,
  PrepareVersionInput,
  PrepareVersionResult,
  ProjectVersion,
  ProjectVersions,
} from "./types";

export interface DeliveryClient {
  /** A server without links answers `supported: false` rather than failing. */
  readLinks(wsId: string, issueId: string, signal?: AbortSignal): Promise<IssueLinks>;
  passIssue(issueId: string, input: PassInput): Promise<PassResult>;
  askBack(issueId: string, input: AskBackInput): Promise<AskBackResult>;
  /** The roads of a project's repositories, what waits on each and its latest versions. */
  readVersions(wsId: string, projectId: string, signal?: AbortSignal): Promise<ProjectVersions>;
  readIssueVersion(wsId: string, issueId: string, signal?: AbortSignal): Promise<IssueVersion>;
  /** Rejects with `VersionOpenError` when another road of the repository has a version open. */
  prepareVersion(projectId: string, input: PrepareVersionInput): Promise<PrepareVersionResult>;
  saveDelivery(projectId: string, settings: DeliverySettings): Promise<void>;
}

/** Another version of the repository is still open, on another road. */
export class VersionOpenError extends Error {
  constructor(
    message: string,
    readonly version: ProjectVersion,
  ) {
    super(message);
    this.name = "VersionOpenError";
  }
}

export const NO_LINKS: IssueLinks = { supported: false, came_from: [], came_out: [], path: [] };

export const NO_VERSIONS: ProjectVersions = {
  supported: false,
  version_workflow_id: null,
  reopen_forbidden: false,
  repositories: [],
  versions: [],
};

export const NO_ISSUE_VERSION: IssueVersion = { supported: false, version: null, included_in: [] };

const notConnected = (): Promise<never> => Promise.reject(new Error("not connected"));

let client: DeliveryClient = {
  readLinks: async () => NO_LINKS,
  passIssue: notConnected,
  askBack: notConnected,
  readVersions: async () => NO_VERSIONS,
  readIssueVersion: async () => NO_ISSUE_VERSION,
  prepareVersion: notConnected,
  saveDelivery: notConnected,
};

export const deliveryClient = (): DeliveryClient => client;

/** Tests and harnesses answer in place of the server. */
export function setDeliveryClient(next: DeliveryClient): DeliveryClient {
  const before = client;
  client = next;
  return before;
}
