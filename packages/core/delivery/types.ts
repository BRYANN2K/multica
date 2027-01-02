// Passing a task on between the studios of a project, and the versions a
// project releases. The server's own shapes, under the names the screens use.

import type {
  HandoffContract,
  HandoffContractInput,
  HandoffIssueRef,
  HandoffLink,
  HandoffPathNode,
  HandoffResult,
  IssueHandoffs,
  IssueVersion as ServerIssueVersion,
  PassIssueInput,
  ProjectDeliveryInput,
  ProjectVersions as ServerProjectVersions,
  StudioRef,
} from "../types/handoff";

export type {
  AskBackInput,
  AskBackResult,
  ContractCriterion,
  PrepareVersionInput,
  PrepareVersionResult,
  ProjectVersion,
  VersionArrival,
  VersionPull,
  VersionRepository,
  VersionWaiting,
} from "../types/handoff";

export type LinkIssue = HandoffIssueRef;
export type LinkStudio = StudioRef;
export type Contract = HandoffContract;
export type ContractInput = HandoffContractInput;
export type IssueLink = HandoffLink;
export type PathTask = HandoffPathNode;
export type PassInput = PassIssueInput;
export type PassResult = HandoffResult;
export type DeliverySettings = ProjectDeliveryInput;

/** False on a server without the endpoint: nothing is offered then. */
interface Supported {
  supported: boolean;
}
export type IssueLinks = Omit<IssueHandoffs, "issue_id"> & Supported;
export type ProjectVersions = ServerProjectVersions & Supported;
export type IssueVersion = ServerIssueVersion & Supported;
