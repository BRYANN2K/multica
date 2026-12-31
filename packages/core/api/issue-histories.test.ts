// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./client";

const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
const read = () => new ApiClient("https://api.example.test").listIssueHistories("ws", ["i1"]);

afterEach(() => vi.unstubAllGlobals());

describe("listIssueHistories", () => {
  it("reads the histories and the models", async () => {
    answer(200, { issues: [{ issue_id: "i1", timeline: [], runs: [{ id: "r1" }] }], models: { r1: "large" } });
    const read1 = await read();
    expect(read1.supported).toBe(true);
    expect(read1.issues?.[0]?.runs[0]?.id).toBe("r1");
    expect(read1.models).toEqual({ r1: "large" });
  });

  it("says a server without the route does not have it", async () => {
    answer(405, "Method Not Allowed");
    expect((await read()).supported).toBe(false);
    answer(404, "404 page not found");
    expect((await read()).supported).toBe(false);
  });

  it("hands back nothing to read for an answer it cannot read", async () => {
    answer(200, { issues: "no" });
    expect((await read()).issues).toBeNull();
  });
});
