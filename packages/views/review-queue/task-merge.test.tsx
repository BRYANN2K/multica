// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GitHubPullRequest, Issue, IssueWorkflow } from "@multica/core/types";
import { setApiInstance } from "@multica/core/api";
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
    listTimeline: async () => [],
    listIssueTimeline: async () => [],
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
