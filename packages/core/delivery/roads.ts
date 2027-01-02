// The roads a version of a repository can take, as the project's settings of
// the repository say. Nothing is read from a branch name.

import type { ProjectResource } from "../types";
import type { VersionArrival } from "./types";
import { repoOf } from "../projects/branches";

export interface RoadBranch {
  branch: string;
  /** The status the version's task takes when it arrives. Empty moves nothing. */
  step?: string;
  optional?: boolean;
}

export interface ReleaseRoad {
  key: string;
  name?: string;
  advised?: boolean;
  /** The lane a version on this road takes in its workflow. */
  lane_key?: string;
  /** Where the work gathers first, then each place a version arrives. */
  branches: RoadBranch[];
}

/** The server's limits. */
export const MAX_ROADS = 8;
export const MAX_ROAD_BRANCHES = 8;

/** The roads written on a repository resource; a shape this build cannot read is none. */
export function roadsOf(resource: Pick<ProjectResource, "resource_ref">): ReleaseRoad[] {
  const raw = (resource.resource_ref as { release_roads?: unknown }).release_roads;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((road: unknown): ReleaseRoad[] => {
    const r = road as Partial<ReleaseRoad> | null;
    if (!r || typeof r.key !== "string" || !Array.isArray(r.branches)) return [];
    const branches = r.branches.flatMap((b) =>
      b && typeof b.branch === "string" && b.branch
        ? [{ branch: b.branch, ...(typeof b.step === "string" && b.step ? { step: b.step } : {}), ...(b.optional === true ? { optional: true } : {}) }]
        : [],
    );
    return branches.length < 2
      ? []
      : [
          {
            key: r.key,
            ...(typeof r.name === "string" && r.name ? { name: r.name } : {}),
            ...(r.advised === true ? { advised: true } : {}),
            ...(typeof r.lane_key === "string" && r.lane_key ? { lane_key: r.lane_key } : {}),
            branches,
          },
        ];
  });
}

export interface RoadRepo {
  resource: ProjectResource;
  repo: string;
  roads: ReleaseRoad[];
}

/** The GitHub repositories of a project, with their roads. */
export function roadRepos(resources: readonly ProjectResource[]): RoadRepo[] {
  return resources.flatMap((resource) => {
    const url = (resource.resource_ref as { url?: unknown }).url;
    const repo = resource.resource_type === "github_repo" && typeof url === "string" ? repoOf(url) : null;
    return repo ? [{ resource, repo, roads: roadsOf(resource) }] : [];
  });
}

/** The road to propose first: the one marked, else the only one. */
export function advisedRoad(roads: readonly ReleaseRoad[]): ReleaseRoad | null {
  return roads.find((road) => road.advised) ?? (roads.length === 1 ? roads[0]! : null);
}

/** What a road is called: its name, else its branches in order. */
export const roadName = (road: ReleaseRoad): string => road.name || road.branches.slice(1).map((b) => b.branch).join(" → ");

/** A key that no road of the repository has yet. */
export function freeRoadKey(roads: readonly ReleaseRoad[]): string {
  const used = new Set(roads.map((r) => r.key));
  let n = roads.length + 1;
  while (used.has(`road-${n}`)) n++;
  return `road-${n}`;
}

export type RoadProblem = "branches" | "unnamed" | "twice" | "first" | "last_optional" | "ref";

/** What the server would refuse, said before it is sent. */
export function roadProblem(road: ReleaseRoad): RoadProblem | null {
  const names = road.branches.map((b) => b.branch.trim());
  if (names.length < 2 || names.length > MAX_ROAD_BRANCHES) return "branches";
  if (names.some((name) => !name)) return "unnamed";
  if (names.some((name) => name.startsWith("-") || name === "HEAD" || /[\s~^:?*\[\\]|\.\.|@\{|\/\/|^\/|\/$|\.$|\.lock$/.test(name))) return "ref";
  if (new Set(names).size !== names.length) return "twice";
  if (road.branches[0]!.step || road.branches[0]!.optional) return "first";
  if (road.branches.at(-1)!.optional) return "last_optional";
  return null;
}

export type StopState =
  /** Where the work gathers. */
  | "gathered"
  | "arrived"
  /** Arrived, then undone. */
  | "reverted"
  /** Passed over on the way further: nothing was asked of an optional one. */
  | "skipped"
  | "jumped"
  | "next"
  | "ahead";

export interface RoadStop {
  branch: string;
  optional: boolean;
  state: StopState;
  /** The latest arrival on the branch, undone or not. */
  arrival: VersionArrival | null;
}

/** Where a version is on its road, from the arrivals written for it. */
export function versionStops(road: ReleaseRoad, arrivals: readonly VersionArrival[]): RoadStop[] {
  const latest = (branch: string) => {
    const on = arrivals.filter((a) => a.branch === branch);
    const standing = on.filter((a) => a.reverted_by_number === null);
    return (standing.length ? standing : on).toSorted((a, b) => b.merged_at.localeCompare(a.merged_at))[0] ?? null;
  };
  const reached = road.branches.map((b, i) => (i === 0 ? null : latest(b.branch)));
  const furthest = reached.reduce((at, arrival, i) => (arrival && arrival.reverted_by_number === null ? i : at), 0);
  return road.branches.map((b, i) => {
    const arrival = reached[i] ?? null;
    const state: StopState =
      i === 0
        ? "gathered"
        : arrival
          ? arrival.reverted_by_number === null
            ? "arrived"
            : "reverted"
          : i < furthest
            ? b.optional
              ? "skipped"
              : "jumped"
            : i === furthest + 1
              ? "next"
              : "ahead";
    return { branch: b.branch, optional: !!b.optional, state, arrival };
  });
}
