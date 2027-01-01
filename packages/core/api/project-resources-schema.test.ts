// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ListProjectResourcesResponse } from "../types";
import { parseWithFallback } from "./schema";
import { ListProjectResourcesResponseSchema } from "./schemas";

const parse = (raw: unknown) =>
  parseWithFallback<ListProjectResourcesResponse>(raw, ListProjectResourcesResponseSchema, { resources: [], total: 0 }, {
    endpoint: "test",
  });

describe("ListProjectResourcesResponseSchema", () => {
  it("keeps unknown resource types and fields", () => {
    const { resources } = parse({
      resources: [{ id: "r1", resource_type: "later_type", resource_ref: { a: 1 }, extra: true }],
      total: 1,
    });
    expect(resources[0]).toMatchObject({ resource_type: "later_type", resource_ref: { a: 1 }, extra: true, label: null });
  });

  it("drops an unreadable row and defaults an unreadable ref", () => {
    const { resources } = parse({ resources: [null, { id: "r2", resource_ref: "nope" }], total: 2 });
    expect(resources).toHaveLength(1);
    expect(resources[0]?.resource_ref).toEqual({});
  });

  it.each([null, "html", { resources: "x" }])("falls back on %j", (raw) => {
    expect(parse(raw)).toEqual({ resources: [], total: 0 });
  });
});
