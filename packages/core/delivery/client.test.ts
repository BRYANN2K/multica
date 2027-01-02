// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, setApiInstance } from "../api";
import { deliveryClient, VersionOpenError } from "./client";

const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));
const sent = () => {
  const [url, init] = vi.mocked(fetch).mock.calls.at(-1)! as [string, RequestInit];
  return [init.method ?? "GET", new URL(url).pathname, init.body ? JSON.parse(init.body as string) : undefined];
};

beforeEach(() => setApiInstance(new ApiClient("https://api.example.com")));
afterEach(() => vi.unstubAllGlobals());

const VERSION = { id: "v1", project_id: "p1", repository: "example/shop", road: { key: "r", branches: [{ branch: "a" }, { branch: "b" }] } };

describe("the server behind the screens", () => {
  it("reads an older server as one that offers nothing", async () => {
    answer(404, "404 page not found");
    expect((await deliveryClient().readLinks("w", "i1")).supported).toBe(false);
    expect((await deliveryClient().readVersions("w", "p1")).supported).toBe(false);
    expect((await deliveryClient().readIssueVersion("w", "i1")).supported).toBe(false);
  });

  it("gives lists to screens even when the answer leaves them out", async () => {
    answer(200, {});
    expect(await deliveryClient().readLinks("w", "i1")).toMatchObject({ supported: true, came_from: [], came_out: [], path: [] });
    expect(await deliveryClient().readVersions("w", "p1")).toMatchObject({ supported: true, repositories: [], versions: [] });
  });

  it("names the version that stands in the way", async () => {
    answer(409, { code: "version_open", error: "a version is open", version: VERSION });
    const error = await deliveryClient().prepareVersion("p1", { repository: "example/shop", road_key: "r" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VersionOpenError);
    expect((error as VersionOpenError).version).toMatchObject({ id: "v1", tasks: [], arrivals: [] });
    expect(sent()).toEqual(["POST", "/api/projects/p1/versions", { repository: "example/shop", road_key: "r" }]);
  });

  it("sends findings together and gives each its task", async () => {
    answer(200, { results: [] });
    expect(await deliveryClient().makeFindingTasks("i1", [{ key: "a", workflow_id: "w1", title: "A" }])).toEqual([]);
    expect(sent()).toEqual(["POST", "/api/issues/i1/findings", { findings: [{ key: "a", workflow_id: "w1", title: "A" }] }]);
  });

  it("keeps another refusal as it was said", async () => {
    answer(409, { code: "nothing_to_release", error: "nothing was merged" });
    await expect(deliveryClient().prepareVersion("p1", {})).rejects.toThrow("nothing was merged");
  });
});
