// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./client";

afterEach(() => vi.unstubAllGlobals());

const read = (response: Response) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  return new ApiClient("https://api.example.test").getIssueRunFailures("ws");
};

const refused = (error: string) => Response.json({ error }, { status: 404 });

describe("an endpoint the server may not have", () => {
  it("reads an unknown route as unsupported", async () => {
    await expect(read(new Response("404 page not found", { status: 404 }))).resolves.toMatchObject({ supported: false });
    await expect(read(new Response("", { status: 405 }))).resolves.toMatchObject({ supported: false });
  });

  // An older server can match a new path with an `{id}` route of its own.
  it("reads a path taken for an id as unsupported", async () => {
    await expect(read(refused("issue not found"))).resolves.toMatchObject({ supported: false });
  });

  it("does not read a refused workspace as an older server", async () => {
    await expect(read(refused("workspace not found"))).rejects.toMatchObject({ status: 404 });
  });
});
