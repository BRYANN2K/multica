// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GitHubPullRequest, Issue, IssueWorkflow } from "@multica/core/types";
import { ApiError, setApiInstance } from "@multica/core/api";
import { renderWithI18n } from "../test/i18n";
import { TaskMerge } from "./task-merge";

const step = (status_key: string, type: string) => ({ status_key, handler: { type, id: type === "none" ? undefined : "x" } });
const flow = (id: string, ...steps: [string, string][]) => ({ id, steps: steps.map(([key, type]) => step(key, type)) }) as unknown as IssueWorkflow;
// The project's own workflow knows nothing of the step the task is on.
const WHOLE = flow("whole", ["salle", "none"]);
const OWN = flow("own", ["faire", "agent"], ["relire", "member"]);

const held = vi.hoisted(() => ({ workflows: [] as unknown[], train: null as unknown, cards: [] as unknown[] }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/issue-workflows", async (original) => ({
  ...(await original<object>()),
  useIssueWorkflows: () => ({ workflows: held.workflows, isLoaded: true }),
}));
vi.mock("../projects/components/plan/plan-host", () => ({ usePlanHost: () => ({ train: held.train }) }));
vi.mock("../projects/components/plan/use-plan", () => ({
  usePlan: () => ({
    loading: false,
    cards: held.cards,
    pullsByIssue: { t1: [{ provider: "github", repo_owner: "example", repo_name: "shop", number: 7, title: "Change", state: "open" }] },
    workflowOf: () => WHOLE,
  }),
}));

const pull = { provider: "github", repo_owner: "example", repo_name: "shop", number: 7, html_url: "https://example.com/7" } as GitHubPullRequest;

function show(workflowId: string | null, props: { label?: string; compact?: boolean } = {}) {
  const issue = { id: "t1", status: "relire", workflow_id: workflowId, project_id: "p1" } as Issue;
  // The list of tasks does not say which workflow a task follows.
  held.cards = [{ issue: { ...issue, workflow_id: null } }];
  renderWithI18n(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TaskMerge issue={issue} pull={pull} {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  held.workflows = [WHOLE, OWN];
  held.train = { plan: vi.fn(), start: vi.fn(), stop: vi.fn(), list: async () => [], onChange: () => () => {} };
});
afterEach(cleanup);

it("reads where a task is reviewed from the studio it is in", async () => {
  show("own");
  expect(screen.getByRole("button", { name: /merge/i })).toBeDefined();
  await waitFor(() => expect(screen.queryByText(/not waiting for a review/i)).toBeNull());
});

it("still refuses a task whose steps have no review there", () => {
  show(null);
  expect(screen.getByText(/not waiting for a review/i)).toBeDefined();
});

it("says where it merges before the train has planned anything, and why it waits, whole", async () => {
  setApiInstance({
    listProjectResources: async () => ({ resources: [{ id: "r", resource_type: "github_repo", resource_ref: { url: "https://github.com/example/shop", release_roads: [{ key: "a", branches: [{ branch: "dev" }, { branch: "main" }] }] } }], total: 1 }),
    getIssue: async () => ({ id: "t1", description: "" }),
    listTimeline: async () => [],
    getIssueVerdicts: async () => ({ verdicts: [], cases: [], supported: true }),
  } as never);
  show("own", { compact: true });
  expect(await screen.findByRole("button", { name: "Merge into dev" })).toBeDefined();
  expect(screen.getByText("No check of its criteria to read").className).toContain("sr-only");
});

it("leads to the pull request where nothing can merge from here", () => {
  held.train = undefined;
  show("own");
  expect(screen.getByRole("link").getAttribute("href")).toBe("https://example.com/7");
});

describe("the verdicts a merge waits for", () => {
  const TASK = { id: "t1", description: "- AC-1: The cart is kept\n- AC-2: The date is shown" };
  const passed = (criterion: string, more: object = {}) => ({ criterion, result: "pass", kind: "criterion", author_type: "agent", updated_at: "2026-01-01T00:00:00Z", position: 1, ...more });
  const table = { type: "comment", id: "c1", actor_type: "agent", actor_id: "a", created_at: "2026-01-01T00:00:00Z", content: "| AC | Verdict |\n| --- | --- |\n| AC-1 | Held |\n| AC-2 | Held |" };
  const halfHeld = { ...table, content: table.content.replace("| AC-2 | Held |", "| AC-2 | Not held |") };
  const plan = vi.fn(async () => ({ repo: "example/shop", projectId: "p1", target: "dev", targetSha: "a", squash: false, checks: ["tests"], refusal: null, cars: [{ number: 7, issueId: "t1", reason: null }] }));

  function open(server: object | (() => Promise<object>), timeline: object[] = []) {
    plan.mockClear();
    held.train = { ...(held.train as object), plan };
    setApiInstance({
      listProjectResources: async () => ({ resources: [], total: 0 }),
      getIssue: async () => TASK,
      listTimeline: async () => timeline,
      getIssueVerdicts: typeof server === "function" ? server : async () => ({ verdicts: [], cases: [], supported: true, ...server }),
    } as never);
    show("own");
  }
  const button = () => screen.getByRole("button", { name: /merge/i }) as HTMLButtonElement;

  it.each([
    ["the server's", { verdicts: [passed("AC-1"), passed("The date is shown")] }, []],
    ["a comment's, when the server has none", {}, [table]],
    ["the server's, one of them a person's", { verdicts: [passed("AC-1"), passed("AC-2", { author_type: "member" })] }, []],
    ["a comment's, corrected by a person", { verdicts: [passed("AC-2", { author_type: "member" })] }, [halfHeld]],
    ["a comment's, after a person took theirs back", { verdicts: [passed("AC-2", { author_type: "member", result: "unknown" })] }, [table]],
    ["a comment's, on a server that keeps none", { supported: false, unreadable: true }, [table]],
  ])("opens on %s", async (_, server, timeline) => {
    open(server, timeline);
    await waitFor(() => expect(button().disabled).toBe(false));
  });

  it.each([
    ["a criterion nobody judged", { verdicts: [passed("AC-1")] }, "1 of 2 criteria held. Not yet: AC-2"],
    ["a criterion being checked", { verdicts: [passed("AC-1"), passed("AC-2", { result: "running" })] }, "1 of 2 criteria held. Not yet: AC-2"],
    ["a person who says not held", { verdicts: [passed("AC-2", { author_type: "member", result: "fail" })] }, "1 of 2 criteria held. Not yet: AC-2"],
    ["a failed case that blocks", { verdicts: [passed("AC-1"), passed("AC-2")], cases: [{ ...passed("Turn the tablet"), kind: "case", result: "fail", blocking: true }] }, "A case failed and blocks: Turn the tablet"],
    ["an answer it does not understand", { unreadable: true }, "Its checks could not be read"],
    ["a server that fails", async () => Promise.reject(new ApiError("down", 403, "Forbidden")), "Its checks could not be read"],
  ])("is held by %s, and says which", async (_, server, said) => {
    // The tables of the comments hold: they must not speak here.
    open(server, [table]);
    expect(await screen.findByText(said)).toBeDefined();
    expect(button().disabled).toBe(true);
    expect(plan).not.toHaveBeenCalled();
  });

  it("is held while the verdicts load", async () => {
    open(() => new Promise(() => {}), [table]);
    await new Promise((done) => setTimeout(done, 50));
    expect(button().disabled).toBe(true);
    expect(plan).not.toHaveBeenCalled();
  });
});
