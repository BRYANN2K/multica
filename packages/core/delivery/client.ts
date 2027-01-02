// The one door from these screens to the server's passing, links and versions.
// Nothing else in the app calls those endpoints.

import { api, ApiError } from "../api";
import { PrepareVersionResultSchema } from "../api/handoff-schemas";
import type { FindingInput, FindingResult } from "../types/handoff";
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
  /** A linked task for each finding, all or none; one already made into a task gives that one. */
  makeFindingTasks(issueId: string, findings: FindingInput[]): Promise<FindingResult[]>;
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

/** Refused with the version that stands in the way, when the server names it. */
function versionOpen(error: unknown): unknown {
  const body = error instanceof ApiError && error.status === 409 ? (error.body as { code?: unknown; version?: unknown } | undefined) : undefined;
  if (body?.code !== "version_open") return error;
  const version = PrepareVersionResultSchema.shape.version.safeParse(body.version);
  return version.success ? new VersionOpenError((error as ApiError).message, version.data as ProjectVersion) : error;
}

let client: DeliveryClient = {
  readLinks: (wsId, issueId, signal) => api.getIssueHandoffs(wsId, issueId, signal),
  passIssue: (issueId, input) => api.passIssue(issueId, input),
  askBack: (issueId, input) => api.askBack(issueId, input),
  makeFindingTasks: (issueId, findings) => api.createIssueFindings(issueId, { findings }),
  readVersions: (wsId, projectId, signal) => api.getProjectVersions(wsId, projectId, signal),
  readIssueVersion: (wsId, issueId, signal) => api.getIssueVersion(wsId, issueId, signal),
  prepareVersion: (projectId, input) =>
    api.prepareVersion(projectId, input).catch((error: unknown) => {
      throw versionOpen(error);
    }),
  saveDelivery: async (projectId, settings) => void (await api.setProjectDelivery(projectId, settings)),
};

export const deliveryClient = (): DeliveryClient => client;

/** Tests and harnesses answer in place of the server. */
export function setDeliveryClient(next: DeliveryClient): DeliveryClient {
  const before = client;
  client = next;
  return before;
}
