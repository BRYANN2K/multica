// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { listAllIssues } from "./list-all";

vi.mock("../api", () => ({ api: { listIssues: vi.fn() } }));

const pageOf = (total: number) =>
  vi.mocked(api.listIssues).mockImplementation(async (params) => {
    const from = params?.offset ?? 0;
    const length = Math.min(params?.limit ?? 100, total - from);
    return { issues: Array.from({ length }, (_, i) => ({ id: String(from + i) })), total } as never;
  });

describe("listAllIssues", () => {
  it("hands over the first page while the others are read", async () => {
    pageOf(250);
    const first = vi.fn();
    expect(await listAllIssues({}, first)).toHaveLength(250);
    expect(first).toHaveBeenCalledTimes(1);
    expect(first.mock.calls[0]![0]).toHaveLength(100);
  });

  it("says nothing when one page holds them all", async () => {
    pageOf(100);
    const first = vi.fn();
    expect(await listAllIssues({}, first)).toHaveLength(100);
    expect(first).not.toHaveBeenCalled();
  });
});
