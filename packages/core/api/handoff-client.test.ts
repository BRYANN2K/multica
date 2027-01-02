// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./client";

const issue = {
  id: "new", workspace_id: "w", number: 8, identifier: "WRK-8", title: "工房", description: null, status: "todo", priority: "none",
  assignee_type: null, assignee_id: null, creator_type: "member", creator_id: "m", parent_issue_id: null, project_id: "p",
  position: 1, start_date: null, due_date: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
};
const ref = { id: "new", identifier: "WRK-8", title: "工房", status: "todo", project_id: "p", workflow_id: "wf-b" };
const link = { id: "l", kind: "passed", source_issue_id: "old", target_issue_id: "new", source: { ...ref, id: "old" }, target: ref, contract: null };
const version = { id: "v", project_id: "p", issue: ref, repository: "owner/repo", road: { key: "weit", branches: [{ branch: "a" }, { branch: "b", step: "s" }] }, origin: "prepared" };

const answer = (...bodies: unknown[]) => {
  const fetcher = vi.fn();
  for (const body of bodies) fetcher.mockResolvedValueOnce(body instanceof Response ? body : Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
const client = () => new ApiClient("https://api.example.test");
const missing = () => new Response("404 page not found\n", { status: 404 });

afterEach(() => vi.unstubAllGlobals());

describe("links between tasks", () => {
  it("reads links both ways and the path, dropping only what it cannot read", async () => {
    answer({
      issue_id: "new",
      came_from: [
        { ...link, contract: { schema_version: 1, criteria: [{ number: "AC-1", text: "x", result: "later" }, { text: "no number" }], decided: ["a", 3] } },
        { id: 4 },
      ],
      came_out: null,
      path: [{ ...ref, id: "old", relation: "before", kind: "passed" }, { ...ref, relation: "self" }, { ...ref, relation: "sideways" }],
    });
    const read = await client().getIssueHandoffs("w", "new");
    expect(read).toMatchObject({ supported: true, came_out: [] });
    expect(read.came_from).toHaveLength(1);
    expect(read.came_from[0]!.contract).toMatchObject({ criteria: [{ number: "AC-1", result: undefined }], decided: ["a"], links: [], fields: [], not_checked: [] });
    expect(read.path.map((node) => node.relation)).toEqual(["before", "self"]);
  });

  it("says when the server knows nothing of them", async () => {
    answer(missing(), missing(), missing());
    expect(await client().getIssueHandoffs("w", "new")).toEqual({ issue_id: "", came_from: [], came_out: [], path: [], supported: false });
    expect(await client().getIssueVersion("w", "new")).toEqual({ version: null, included_in: [], supported: false });
    expect(await client().getProjectVersions("w", "p")).toMatchObject({ repositories: [], versions: [], supported: false });
  });

  it("sends each act and reads its task", async () => {
    const fetcher = answer(
      { created: true, issue, link },
      { results: [{ key: "k", created: false, issue, link }] },
      { created: false, issue, link: { ...link, kind: "question" }, reopened: true, waiting: true },
      { created: true, issue, version },
    );
    const api = client();
    expect(await api.passIssue("old", { workflow_id: "wf-b", contract: { fields: { wette: "klein" } } })).toMatchObject({ created: true, issue: { id: "new" } });
    expect(await api.createIssueFindings("old", { findings: [{ key: "k", workflow_id: "wf-b", title: "t" }] })).toMatchObject([{ key: "k", created: false }]);
    expect(await api.askBack("new", { question: "?" })).toMatchObject({ reopened: true, waiting: true });
    expect(await api.prepareVersion("p")).toMatchObject({ version: { id: "v", arrivals: [], tasks: [] } });
    expect(fetcher.mock.calls.map(([url, init]) => `${init.method} ${new URL(url as string).pathname}`)).toEqual([
      "POST /api/issues/old/handoffs", "POST /api/issues/old/findings", "POST /api/issues/new/ask-back", "POST /api/projects/p/versions",
    ]);
  });

  it("fails an act whose answer cannot be read", async () => {
    answer({ created: true }, { results: [{ key: "k" }] }, {});
    await expect(client().passIssue("old", { workflow_id: "wf-b" })).rejects.toThrow();
    await expect(client().createIssueFindings("old", { findings: [] })).rejects.toThrow();
    await expect(client().setProjectDelivery("p", { reopen_forbidden: true })).rejects.toThrow();
  });

  it("carries the path on the studio lists, and none from an older server", async () => {
    const task = { id: "new", status_key: "todo" };
    answer({ tasks: [{ ...task, path: [{ ...ref, id: "old", relation: "before" }, { ...ref, relation: "self" }] }, task], total: 2 });
    const page = await client().listFactoryTasks("w", "wf-b", {});
    expect(page.tasks.map((t) => t.path?.length)).toEqual([2, 0]);
  });
});

describe("versions of a project", () => {
  it("keeps the repositories it can read", async () => {
    answer({
      repositories: [
        { repository: "owner/repo", roads: [version.road, { key: "broken" }], branches: [{ branch: "a" }], waiting: [{ road_key: "weit", from: "a", to: "b", pull_requests: [{ number: 3 }, {}] }], open_version: { id: 1 } },
        null,
      ],
      versions: [version],
    });
    const read = await client().getProjectVersions("w", "p");
    expect(read).toMatchObject({ version_workflow_id: null, reopen_forbidden: false });
    expect(read.repositories).toHaveLength(1);
    expect(read.repositories[0]).toMatchObject({ roads: [{ key: "weit" }], open_version: null, other_arrivals: [], waiting: [{ pull_requests: [{ number: 3, title: "" }] }] });
  });
});
