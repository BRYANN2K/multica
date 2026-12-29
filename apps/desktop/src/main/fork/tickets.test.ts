// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHub } from "./tickets-github";
import { Linear } from "./tickets-linear";

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const sent = (call = 0) => {
  const [url, init] = fetchMock.mock.calls[call] as [string, RequestInit];
  return { url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined };
};

beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("Linear", () => {
  const issue = {
    id: "uuid",
    identifier: "ABC-12",
    title: "Red test",
    description: null,
    url: "https://linear.app/acme/issue/ABC-12",
    priority: 2,
    state: { id: "s1", name: "In Review", type: "started" },
    assignee: { id: "u1", displayName: "kim" },
  };

  it("asks for tickets by team and number", async () => {
    fetchMock.mockResolvedValue(answer({ data: { issues: { nodes: [issue] } } }));
    const [ticket] = await new Linear("key").read(["ABC-12", "ABC-13", "XY-1"]);
    expect(sent().body.variables.filter.or).toEqual([
      { team: { key: { eq: "ABC" } }, number: { in: [12, 13] } },
      { team: { key: { eq: "XY" } }, number: { in: [1] } },
    ]);
    expect(ticket).toMatchObject({
      id: "ABC-12",
      description: "",
      priority: "high",
      state: { kind: "in_review" },
      assignee: { id: "u1", name: "kim" },
    });
  });

  it("changes only what was changed", async () => {
    fetchMock.mockResolvedValue(answer({ data: { issueUpdate: { issue } } }));
    await new Linear("key").update("ABC-12", { priority: "none" });
    await new Linear("key").update("ABC-12", { assigneeId: null });
    expect(sent(0).body.variables.input).toEqual({ priority: 0 });
    expect(sent(1).body.variables.input).toEqual({ assigneeId: null });
  });

  it("says what Linear refused", async () => {
    fetchMock.mockResolvedValueOnce(answer({ errors: [{ message: "x", extensions: { code: "AUTHENTICATION_ERROR" } }] }, 400));
    await expect(new Linear("bad").account()).rejects.toThrow("Linear refused the key");
    fetchMock.mockResolvedValueOnce(answer({ errors: [{ message: "x", extensions: { userPresentableMessage: "Not your team" } }] }));
    await expect(new Linear("key").comment("ABC-12", "Hi")).rejects.toThrow("Not your team");
  });
});

describe("Linear, everything open", () => {
  const node = (n: number, over: object = {}) => ({
    identifier: `ABC-${n}`, title: "T", description: null, url: `https://linear.app/acme/issue/ABC-${n}`, priority: 0,
    state: { id: "s", name: "Todo", type: "unstarted" }, assignee: null, updatedAt: "2026-01-01", team: { key: "ABC" },
    creator: null, labels: { nodes: [] }, attachments: { nodes: [] }, ...over,
  });
  const page = (nodes: object[], hasNextPage = false) => answer({ data: { issues: { nodes, pageInfo: { hasNextPage, endCursor: "next" } } } });

  it("reads page after page, and says whose they are", async () => {
    const pull = (number: number, metadata: object) => ({ url: `https://github.com/acme/site/pull/${number}`, metadata });
    fetchMock
      .mockResolvedValueOnce(page([node(1, { assignee: { id: "me", displayName: "kim" }, attachments: { nodes: [pull(4, { status: "merged" }), pull(5, { draft: true })] } })], true))
      .mockResolvedValueOnce(page([node(2, { assignee: { id: "u2", displayName: "noa" } })]));
    const { tickets, cut } = await new Linear("key").open("me", ["OLD"]);
    expect(tickets.map(({ id, mine }) => [id, mine])).toEqual([["ABC-1", true], ["ABC-2", false]]);
    expect(tickets[0]!.pulls).toEqual([{ id: "acme/site#5", url: "https://github.com/acme/site/pull/5", draft: true }]);
    expect(sent(0).body.variables.filter.team).toEqual({ key: { nin: ["OLD"] } });
    expect(sent(1).body.variables.after).toBe("next");
    expect(cut).toEqual([]);
  });

  it("says when it stopped before the end", async () => {
    fetchMock.mockImplementation(async () => page([node(1)], true));
    expect((await new Linear("key").open("me", [])).cut).toEqual(["linear:ABC"]);
  });
});

describe("GitHub", () => {
  const issue = { html_url: "u", title: "Bug", body: "Text", state: "closed", state_reason: "completed", assignee: null };

  it("reads issues, and leaves out those that are gone", async () => {
    fetchMock.mockImplementation(async (url: string) => (url.endsWith("/2") ? answer({}, 404) : answer(issue)));
    const tickets = await new GitHub("token").read(["acme/site#1", "acme/site#2"]);
    expect(tickets).toEqual([expect.objectContaining({ id: "acme/site#1", priority: null, state: expect.objectContaining({ kind: "done" }) })]);
  });

  it("asks only the repositories it is given, and says which it could not read", async () => {
    const open = { number: 7, title: "Bug", body: "", url: "https://github.com/acme/site/issues/7", updatedAt: "2026-01-01", author: { login: "noa" }, labels: { nodes: [] }, assignees: { nodes: [{ login: "kim" }] }, closedByPullRequestsReferences: { nodes: [] } };
    const issues = (nodes: object[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
    fetchMock.mockResolvedValue(
      answer({ data: { r0: { hasIssuesEnabled: true, issues: issues([open]) }, r1: { hasIssuesEnabled: false, issues: issues([]) }, r2: null } }),
    );
    const { tickets, unread } = await new GitHub("token").open("kim", ["acme/site", "acme/fork", "acme/gone"]);
    expect(tickets).toEqual([expect.objectContaining({ id: "acme/site#7", source: "github:acme/site", mine: true, author: "noa" })]);
    expect(unread).toEqual(["acme/gone"]);
    expect(sent().body.variables).toMatchObject({ o0: "acme", n0: "site", o1: "acme", n1: "fork" });
    // The repository a fork comes from is never asked for.
    expect(sent().body.query).not.toMatch(/parent/);
  });

  it("closes with a reason, and opens again", async () => {
    fetchMock.mockResolvedValue(answer(issue));
    const github = new GitHub("token");
    await github.update("acme/site#1", { stateId: "not_planned" });
    await github.update("acme/site#1", { stateId: "open" });
    expect(sent(0)).toMatchObject({ method: "PATCH", body: { state: "closed", state_reason: "not_planned" } });
    expect(sent(1).body).toEqual({ state: "open" });
  });

  it("only ever reaches the issue it was asked for", async () => {
    await expect(new GitHub("token").read(["acme/site/../../user#1"])).rejects.toThrow("not a GitHub issue");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
