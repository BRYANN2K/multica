// @vitest-environment node
import { describe, expect, it } from "vitest";
import { advisedRoad, freeRoadKey, gatheringBranch, roadName, roadProblem, roadRepos, versionStops, type ReleaseRoad } from "./roads";
import type { ProjectResource } from "../types";
import type { VersionArrival } from "./types";

const road = (...branches: ReleaseRoad["branches"]): ReleaseRoad => ({ key: "r", branches });
const three = road({ branch: "travail" }, { branch: "essai", optional: true, step: "a" }, { branch: "en-ligne", step: "b" });
const arrival = (branch: string, more: Partial<VersionArrival> = {}): VersionArrival => ({
  branch,
  pr_number: 7,
  merged_at: "2027-01-01T10:00:00Z",
  skipped_branches: [],
  reverted_by_number: null,
  version_id: "v",
  ...more,
});
const states = (r: ReleaseRoad, arrivals: VersionArrival[]) => versionStops(r, arrivals).map((s) => s.state);

describe("gatheringBranch", () => {
  const resource = (url: string, ...release_roads: ReleaseRoad[]) => ({ resource_type: "github_repo", resource_ref: { url, release_roads } }) as unknown as ProjectResource;
  const url = "https://github.com/example/Shop";

  it("is the one every road of the repository starts from, and none when they differ", () => {
    expect(gatheringBranch([resource(url, three, road({ branch: "travail" }, { branch: "en-ligne" }))], "example/shop")).toBe("travail");
    expect(gatheringBranch([resource(url, three, road({ branch: "autre" }, { branch: "en-ligne" }))], "example/shop")).toBeUndefined();
    expect(gatheringBranch([resource("https://github.com/example/other", three)], "example/shop")).toBeUndefined();
  });
});

describe("versionStops", () => {
  it("keeps the name people give a stop", () => {
    const named = roadRepos([{ resource_type: "github_repo", resource_ref: { url: "https://github.com/example/shop", release_roads: [road({ branch: "a" }, { branch: "b", name: "prod" })] } } as unknown as ProjectResource])[0]!.roads[0]!;
    expect(versionStops(named, [])[1]).toMatchObject({ branch: "b", name: "prod" });
  });

  it("waits for the first stop of a version that has not left", () => {
    expect(states(three, [])).toEqual(["gathered", "next", "ahead"]);
    expect(states(road({ branch: "a" }, { branch: "b" }), [])).toEqual(["gathered", "next"]);
  });

  it("follows each arrival along the road", () => {
    expect(states(three, [arrival("essai")])).toEqual(["gathered", "arrived", "next"]);
    expect(states(three, [arrival("essai"), arrival("en-ligne")])).toEqual(["gathered", "arrived", "arrived"]);
  });

  it("tells an optional stop that was skipped from a required one that was jumped over", () => {
    expect(states(three, [arrival("en-ligne")])).toEqual(["gathered", "skipped", "arrived"]);
    const strict = road({ branch: "travail" }, { branch: "essai" }, { branch: "en-ligne" });
    expect(states(strict, [arrival("en-ligne", { skipped_branches: ["essai"] })])).toEqual(["gathered", "jumped", "arrived"]);
  });

  it("shows an arrival that was undone, unless the branch arrived again since", () => {
    expect(states(three, [arrival("en-ligne", { reverted_by_number: 9 })])).toEqual(["gathered", "next", "reverted"]);
    const again = [arrival("en-ligne", { reverted_by_number: 9 }), arrival("en-ligne", { pr_number: 11, merged_at: "2027-01-02T10:00:00Z" })];
    expect(versionStops(three, again)[2]).toMatchObject({ state: "arrived", arrival: { pr_number: 11 } });
  });
});

describe("roads", () => {
  it("reads the roads of a repository and leaves the rest alone", () => {
    const resources = [
      { id: "1", resource_type: "github_repo", resource_ref: { url: "https://github.com/example/shop", release_roads: [three, { key: "broken" }] } },
      { id: "2", resource_type: "github_repo", resource_ref: { url: "https://github.com/example/site" } },
      { id: "3", resource_type: "local_directory", resource_ref: {} },
    ];
    expect(roadRepos(resources as never).map((r) => [r.repo, r.roads.length])).toEqual([
      ["example/shop", 1],
      ["example/site", 0],
    ]);
  });

  it("advises the road marked, else the only one, else none", () => {
    const other = { ...three, key: "s", advised: true };
    expect(advisedRoad([three, other])?.key).toBe("s");
    expect(advisedRoad([three])?.key).toBe("r");
    expect(advisedRoad([three, { ...three, key: "t" }])).toBeNull();
  });

  it("names a road by its branches unless it was given a name", () => {
    expect(roadName(three)).toBe("essai → en-ligne");
    expect(roadName({ ...three, name: "Vite" })).toBe("Vite");
    expect(freeRoadKey([{ ...three, key: "road-2" }])).toBe("road-3");
  });

  it.each([
    ["branches", road({ branch: "a" })],
    ["unnamed", road({ branch: "a" }, { branch: " " })],
    ["ref", road({ branch: "a" }, { branch: "two words" })],
    ["twice", road({ branch: "a" }, { branch: "a" })],
    ["first", road({ branch: "a", step: "x" }, { branch: "b" })],
    ["last_optional", road({ branch: "a" }, { branch: "b", optional: true })],
    [null, three],
  ] as const)("refuses %s before the server does", (problem, candidate) => {
    expect(roadProblem(candidate)).toBe(problem);
  });
});
