import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import { I18nProvider } from "@multica/core/i18n/react";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { RESOURCES } from "../../../locales";
import { NavigationProvider } from "../../../navigation";
import { ResultsSections } from "./results-page";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));

const NOW = Date.now();
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const statuses = ["aside", "build", "check", "over"].map((key, position) => ({
  id: key, key, name: key, category: key === "aside" ? "unstarted" : key === "over" ? "done" : "started", parks_agent: key === "aside", position, color: "gray", icon: "", archived_at: null,
}));
const workflow = { id: "w", is_default: true, project_ids: [], steps: [{ status_key: "aside", handler: { type: "none" }, instructions: "" }, { status_key: "build", handler: { type: "agent", id: "b" }, instructions: "" }, { status_key: "check", handler: { type: "agent", id: "c" }, instructions: "" }] };
const issue = (n: number) => ({ id: `i${n}`, identifier: `EX-${n}`, title: `Card ${n}`, status: "over", project_id: null, updated_at: ago(1), last_activity_at: ago(1) });
const move = (hours: number, from: string, to: string) => ({ id: `${from}${to}`, type: "activity", action: "status_changed", actor_type: "agent", actor_id: "b", created_at: ago(hours), details: { from, to } });

const api = {
  listIssues: vi.fn(async () => ({ issues: [issue(1), issue(2)], total: 2 })),
  listProjects: async () => ({ projects: [], total: 0 }),
  listIssueStatuses: async () => ({ statuses, categories: [], total: statuses.length }),
  listIssueWorkflows: async () => ({ workflows: [workflow] }),
  listTimeline: vi.fn(async (id: string) => [
    move(5, "aside", "build"),
    { id: `t${id}`, type: "comment", actor_type: "agent", actor_id: "c", created_at: ago(3), content: `| AC | Verdict |\n|---|---|\n| AC-1 | ${id === "i1" ? "Held" : "Not proven"} |` },
    move(2, "check", "over"),
  ]),
  listTasksByIssue: async (id: string) => [{ id: `r${id}`, agent_id: "b", status: "completed", created_at: ago(5), started_at: ago(5), completed_at: ago(4) }],
  getTaskUsage: vi.fn(async () => [{ model: "small", output_tokens: 1 }, { model: "large", output_tokens: 9 }]),
  // An older server: every test below reads card by card unless it says not.
  listIssueHistories: vi.fn(async (_wsId: string, _ids: string[]) => ({ supported: false, issues: null as unknown, models: {} })),
};

function show() {
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkspaceSlugProvider slug="acme">
          <NavigationProvider value={{ push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/results", searchParams: new URLSearchParams(), getShareableUrl: (url: string) => url } as never}>
            <ResultsSections days={30} />
          </NavigationProvider>
        </WorkspaceSlugProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.listIssueHistories.mockImplementation(async () => ({ supported: false, issues: null, models: {} }));
  usePlanStore.setState({ settings: { ...DEFAULT_PLAN_SETTINGS, nightTo: 0 } });
  setApiInstance(api as never);
});

it("AC-N8-2: each number opens the cards it counts", async () => {
  show();
  const whole = await screen.findByRole("row", { name: /Whole period/ });
  expect(whole.textContent).toContain("1 / 2");
  fireEvent.click(within(whole).getAllByRole("button", { name: "2" })[0]!);
  expect(await screen.findByText("2 tasks")).toBeTruthy();
  expect(screen.getAllByRole("link", { name: /^Card/ })).toHaveLength(2);
});

it("AC-N8-3: counts a model, and compares it once it has enough checks", async () => {
  show();
  // The model that wrote the most in the run.
  expect((await screen.findByRole("row", { name: /large/ })).textContent).toContain("18 more needed to compare");
  usePlanStore.setState({ settings: { ...DEFAULT_PLAN_SETTINGS, nightTo: 0, modelChecks: 2 } });
  expect((await screen.findByRole("row", { name: /large.*50%/ })).textContent).toContain("1 hr");
});

it("says when the history could not be read", async () => {
  api.listIssues.mockRejectedValueOnce(new Error("offline"));
  show();
  expect((await screen.findByRole("alert")).textContent).toContain("could not be read");
});

it("reads every history in one call when the server can", async () => {
  api.listIssueHistories.mockImplementation(async (_wsId, ids) => ({
    supported: true,
    issues: await Promise.all(ids.map(async (id) => ({ issue_id: id, timeline: await api.listTimeline(id), runs: await api.listTasksByIssue(id) }))),
    models: { ri1: "large", ri2: "large" },
  }));
  api.listTimeline.mockClear();
  show();
  expect((await screen.findByRole("row", { name: /Whole period/ })).textContent).toContain("1 / 2");
  expect((await screen.findByRole("row", { name: /large/ })).textContent).toContain("18 more needed to compare");
  // The question whether it can, then the two cards at once.
  expect(api.listIssueHistories.mock.calls.map(([, ids]) => ids)).toEqual([[], ["i1", "i2"]]);
  expect(api.getTaskUsage).not.toHaveBeenCalled();
});

it("on an older server, reads nothing until the section is on screen, and says how far it is", async () => {
  let show_ = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        show_ = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  const read = api.listTimeline.getMockImplementation()!;
  api.listTimeline.mockImplementation(async (id) => {
    if (id === "i2") await held;
    return read(id);
  });
  show();
  await waitFor(() => expect(api.listIssueHistories).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(api.listIssues).not.toHaveBeenCalled();
  act(() => show_());
  expect(await screen.findByText("1 of 2 tasks read")).toBeTruthy();
  answer();
  expect(await screen.findByRole("row", { name: /Whole period/ })).toBeTruthy();
  api.listTimeline.mockImplementation(read);
  vi.unstubAllGlobals();
});
