/** Synthetic links and versions, for the tests and the capture harness. Not part of the app. */

import { NO_ISSUE_VERSION, NO_LINKS, type DeliveryClient } from "@multica/core/delivery/client";
import type { ReleaseRoad } from "@multica/core/delivery/roads";
import type { IssueLink, LinkIssue, ProjectVersion, ProjectVersions, VersionArrival, VersionPull, VersionRepository } from "@multica/core/delivery/types";

const DAY = 24 * 60 * 60_000;
export const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

export const TITLES = ["Correct an order in one move", "Deposit on a quote", "Pictures kept while offline", "Sort the schedule"];

export const linkIssue = (n: number, more: Partial<LinkIssue> = {}): LinkIssue => ({
  id: `linked-${n}`,
  identifier: `ABC-${n}`,
  title: TITLES[n % TITLES.length]!,
  status: "done",
  project_id: "project-1",
  workflow_id: "wf-st-c",
  ...more,
});

export const pull = (number: number): VersionPull => ({
  number,
  title: TITLES[number % TITLES.length]!,
  url: `https://example.com/example/shop/pull/${number}`,
  merged_at: ago(1),
});

export const arrival = (branch: string, more: Partial<VersionArrival> = {}): VersionArrival => ({
  branch,
  pr_number: 340,
  merged_at: ago(1),
  skipped_branches: [],
  reverted_by_number: null,
  version_id: "version-1",
  ...more,
});

/** One, two and three stops, as a project names them. */
export const ROADS: ReleaseRoad[] = [
  { key: "whole", name: "Trial, then online", advised: true, branches: [{ branch: "work" }, { branch: "trial", optional: true, step: "pack" }, { branch: "online", step: "send" }] },
  { key: "direct", name: "Straight online", branches: [{ branch: "work" }, { branch: "online" }] },
  { key: "trial", name: "Trial only", branches: [{ branch: "work" }, { branch: "trial" }] },
];

export const version = (more: Partial<ProjectVersion> = {}): ProjectVersion => ({
  id: "version-1",
  project_id: "project-1",
  issue: linkIssue(98, { id: "issue-1", title: "Version of January 2", status: "send", workflow_id: "wf-st-d" }),
  repository: "example/shop",
  road: ROADS[0]!,
  origin: "prepared",
  released_at: null,
  created_at: ago(1),
  arrivals: [arrival("trial")],
  tasks: [1, 2, 3, 4].map((n) => ({ issue: linkIssue(n), pull_requests: [300 + n] })),
  pull_requests: [301, 302, 303, 304].map(pull),
  other_pull_requests: [],
  reverted: [],
  since: ago(6),
  until: ago(1),
  ...more,
});

export function repository(tasks = 6, more: Partial<VersionRepository> & { pulls?: number } = {}): VersionRepository {
  const { pulls = tasks, roads = ROADS, ...rest } = more;
  return {
    repository: "example/shop",
    resource_id: "res-1",
    roads,
    branches: [...new Set(roads.flatMap((r) => r.branches.map((b) => b.branch)))].map((branch) => ({
      branch,
      last_arrival: branch === "online" ? arrival(branch, { merged_at: ago(6), version_id: "version-0" }) : null,
    })),
    waiting: roads.map((road) => ({
      road_key: road.key,
      from: road.branches[0]!.branch,
      to: road.branches.at(-1)!.branch,
      since: ago(6),
      pull_requests: Array.from({ length: pulls }, (_, i) => pull(300 + i)),
      reverted: [],
      tasks: Array.from({ length: tasks }, (_, i) => linkIssue(i + 1)),
    })),
    open_version: null,
    other_arrivals: [],
    ...rest,
  };
}

export const versions = (more: Partial<ProjectVersions> = {}): ProjectVersions => ({
  supported: true,
  version_workflow_id: "wf-st-d",
  reopen_forbidden: false,
  repositories: [repository()],
  versions: [
    version({
      id: "version-0",
      issue: linkIssue(61, { title: "Version of December 27" }),
      released_at: ago(6),
      arrivals: [arrival("online", { merged_at: ago(6), version_id: "version-0" })],
    }),
  ],
  ...more,
});

export const link = (more: Partial<IssueLink> = {}): IssueLink => ({
  id: "link-1",
  kind: "passed",
  source_issue_id: "linked-40",
  target_issue_id: "issue-1",
  source: linkIssue(40, { title: "The idea behind it", workflow_id: "wf-st-a" }),
  target: linkIssue(74, { id: "issue-1", status: "in_progress" }),
  from_studio: { workflow_id: "wf-st-a", name: "Explore" },
  to_studio: { workflow_id: "wf-st-c", name: "Assemble" },
  actor_type: "member",
  actor_id: "me",
  created_at: ago(2),
  contract: {
    schema_version: 1,
    criteria: [{ number: "AC-1", text: "A confirmed order offers to create the follow-up.", result: "pass" }],
    decided: ["One order, one follow-up"],
    links: [],
    fields: [{ key: "audience", name: "For whom", value: "The workshop" }],
    not_checked: ["On a small screen"],
    contested: [{ section: "Pitch", by: "Mara", text: "Who is it for?" }],
  },
  ...more,
});

const refused = (): Promise<never> => Promise.reject(new Error("not in this fixture"));

export const fixtureClient = (more: Partial<DeliveryClient> = {}): DeliveryClient => ({
  readLinks: async () => ({ ...NO_LINKS, supported: true }),
  passIssue: refused,
  askBack: refused,
  makeFindingTasks: refused,
  readVersions: async () => versions(),
  readIssueVersion: async () => ({ ...NO_ISSUE_VERSION, supported: true }),
  prepareVersion: refused,
  saveDelivery: refused,
  ...more,
});
