import { describe, expect, it, vi } from "vitest";
import { failedChecks, logTail, PullChecks } from "./pull-checks";

const SHA = "a".repeat(40);
const run = (id: number, name: string, conclusion: string | null, over: object = {}) => ({
  id,
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
  html_url: `https://github.com/acme/shop/actions/runs/77/job/${id}`,
  details_url: null,
  app: { id: 1, slug: "github-actions" },
  ...over,
});

describe("failedChecks", () => {
  it("counts a check started again by its last run", () => {
    const runs = [run(1, "test", "failure"), run(2, "test", "success"), run(3, "lint", "failure"), run(4, "build", null)];
    expect(failedChecks(runs).map(({ name }) => name)).toEqual(["lint"]);
  });
});

describe("logTail", () => {
  it("ends on the last error, without times, colors and cleaning", () => {
    const log = [
      "2026-12-30T10:00:00.0000000Z ##[group]Run tests",
      "2026-12-30T10:00:01.0000000Z \u001b[31mexpected 2, got 3\u001b[0m",
      "2026-12-30T10:00:02.0000000Z ##[error]Process completed with exit code 1.",
      "2026-12-30T10:00:03.0000000Z Post job cleanup.",
    ].join("\n");
    expect(logTail(log, 10)).toBe("expected 2, got 3\nProcess completed with exit code 1.");
    expect(logTail(log, 1)).toBe("Process completed with exit code 1.");
  });
});

describe("PullChecks", () => {
  const answer = (runs: object[]) =>
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url);
      if (path.includes("/check-runs?")) return Response.json({ total_count: runs.length, check_runs: runs });
      if (path.endsWith("/logs")) return new Response("boom\n##[error]it broke");
      return Response.json({ method: init?.method }, { status: 201 });
    });

  it("gives each failure the end of its log", async () => {
    const checks = new PullChecks(async () => "t", answer([run(5, "test", "failure")]) as typeof fetch);
    expect(await checks.failed("acme/shop", SHA, 5)).toEqual([
      { name: "test", url: "https://github.com/acme/shop/actions/runs/77/job/5", log: "boom\nit broke" },
    ]);
  });

  it("starts one workflow again once, whatever failed in it", async () => {
    const request = answer([run(5, "test", "failure"), run(6, "lint", "failure")]);
    await new PullChecks(async () => "t", request as typeof fetch).rerun("acme/shop", SHA);
    const posts = request.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => String(url));
    expect(posts).toEqual(["https://api.github.com/repos/acme/shop/actions/runs/77/rerun-failed-jobs"]);
  });

  it("asks nothing for what is not a commit", async () => {
    const request = answer([]);
    await expect(new PullChecks(async () => "t", request as typeof fetch).rerun("acme/shop/../x", SHA)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
