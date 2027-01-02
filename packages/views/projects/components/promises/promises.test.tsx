import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, setApiInstance } from "@multica/core/api";
import { I18nProvider } from "@multica/core/i18n/react";
import { useModalStore } from "@multica/core/modals";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { dayOf, readRegister, type PromiseRunState, type PromisesApi } from "@multica/core/projects/promises";
import { RESOURCES } from "../../../locales";
import { NavigationProvider } from "../../../navigation";
import { PlanHostProvider } from "../plan/plan-host";
import { PromiseKeeper } from "./keeper";
import { ProjectPromisesSection } from "./promises-section";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/core/paths", async (original) => ({ ...(await original<object>()), useCurrentWorkspace: () => ({ id: "ws", slug: "acme" }) }));

const statuses = [["build", "started"], ["over", "done"]].map(([key, category], position) => ({
  id: key, key, name: key, category, parks_agent: false, position, color: "gray", icon: "", archived_at: null,
}));
const PROJECT = { id: "p-1", title: "Shop" };
const DONE = {
  id: "i1", identifier: "EX-1", title: "Card", status: "over", project_id: "p-1", updated_at: "2026-12-02T10:00:00Z", last_activity_at: null,
  description: "- **AC-1** The page opens\n- **AC-2** It looks right\n- **AC-3** It is fast",
};
const comment = (id: string, content: string) => ({ id, type: "comment", actor_type: "agent", actor_id: "b", created_at: "2026-12-01T09:00:00Z", content, attachments: [] });

interface StoredDoc { id: string; title: string; content: string; revision: number; createdAt: string }
let docs: StoredDoc[] = [];
let issues = [DONE];
const conflict = () => new ApiError("stale", 409, "Conflict", { code: "revision_conflict" });

const api = {
  listProjects: async () => ({ projects: [PROJECT], total: 1 }),
  listMembers: async () => [],
  listIssueStatuses: async () => ({ statuses, categories: [], total: 2 }),
  listIssues: vi.fn(async (params: { status_categories?: string[] }) => {
    const found = params.status_categories?.includes("done") ? issues : [];
    return { issues: found, total: found.length };
  }),
  getIssue: async (id: string) => issues.find((i) => i.id === id),
  getIssueVerdicts: async () => ({ supported: true, verdicts: [], cases: [] }),
  listTimeline: async () => [
    comment("c1", "| AC | Proof | To redo |\n|---|---|---|\n| AC-1 | passes | `bun test page` |\n| AC-2 | picture | open it |"),
    comment("c2", "| AC | Verdict |\n|---|---|\n| AC-1 | Held |\n| AC-2 | Held |\n| AC-3 | Not proven |"),
    { id: "m", type: "activity", action: "status_changed", actor_type: "agent", actor_id: "b", created_at: "2026-12-02T10:00:00Z", details: { from: "build", to: "over" } },
  ],
  listIssuePullRequests: async () => ({ pull_requests: [{ provider: "github", repo_owner: "acme", repo_name: "shop", number: 7, merged_at: "2026-12-02T09:00:00Z" }] }),
  searchDocs: vi.fn(async () => ({ docs: docs.map(({ content: _content, ...doc }) => doc) })),
  getDoc: vi.fn(async (id: string) => structuredClone(docs.find((d) => d.id === id))),
  createDoc: vi.fn(async ({ title, content }: { title: string; content: string }) => {
    const doc = { id: `d${docs.length + 1}`, title, content, revision: 1, createdAt: "2026-12-02" };
    docs.push(doc);
    return doc;
  }),
  updateDoc: vi.fn(async (id: string, { content, baseRevision }: { content: string; baseRevision: number }) => {
    const doc = docs.find((d) => d.id === id)!;
    if (doc.revision !== baseRevision) throw conflict();
    Object.assign(doc, { content, revision: doc.revision + 1 });
    return doc;
  }),
};

let state: PromiseRunState;
let say: (state: PromiseRunState) => void = () => {};
const host = {
  merged: vi.fn(async () => [{ repo: "acme/shop", number: 7, url: "https://github.com/acme/shop/pull/7", branch: "next", commit: "a".repeat(40) }]),
  watch: vi.fn(async () => {}),
  run: vi.fn(async () => {}),
  state: async () => state,
  onChange: (callback: typeof say) => {
    say = callback;
    return () => {};
  },
} satisfies PromisesApi;

function show(desktop = true) {
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkspaceSlugProvider slug="acme">
          <NavigationProvider value={{ push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/results", searchParams: new URLSearchParams(), getShareableUrl: (url: string) => url } as never}>
            <PlanHostProvider value={desktop ? { promises: host } : {}}>
              <PromiseKeeper after={0} />
              <ProjectPromisesSection />
            </PlanHostProvider>
          </NavigationProvider>
        </WorkspaceSlugProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}
const kept = () => readRegister(docs[0]!.content)!.promises;
const rowOf = async (standing: string) =>
  waitFor(() => {
    const row = screen.getAllByTestId("promise-row").find((one) => one.dataset.standing === standing);
    if (!row) throw new Error(`no ${standing}`);
    return row;
  });

beforeEach(() => {
  vi.clearAllMocks();
  docs = [];
  issues = [DONE];
  state = { results: [], running: [], waiting: 0, held: false, errors: [] };
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, registers: {}, keptCards: {} });
  setApiInstance(api as never);
});
afterEach(cleanup);

it("AC-N5-1: a card that is done joins the register of its project, once", async () => {
  show();
  await waitFor(() => expect(docs).toHaveLength(1));
  expect(docs[0]!.title).toBe("Promises of Shop");
  expect(kept()).toMatchObject([
    { id: "AC-1", sentence: "The page opens", card: "EX-1", command: "bun test page", since: "2026-12-02", code: { repo: "acme/shop", branch: "next" } },
    { id: "AC-2", command: null },
  ]);
  await waitFor(() => expect(host.watch).toHaveBeenLastCalledWith("ws", [expect.objectContaining({ key: "i1:AC-1", command: "bun test page" })], 15));

  // Finished again, on a computer that remembers nothing.
  cleanup();
  usePlanStore.setState({ registers: {}, keptCards: {} });
  issues = [{ ...DONE, updated_at: "2026-12-05T10:00:00Z" }];
  show();
  await waitFor(() => expect(usePlanStore.getState().keptCards).toEqual({ i1: "2026-12-05T10:00:00Z" }));
  expect(docs).toHaveLength(1);
  expect(kept()).toHaveLength(2);
  expect(api.updateDoc).not.toHaveBeenCalled();
});

it("does not add a card whose merge cannot be read, and says so", async () => {
  host.merged.mockRejectedValueOnce(new Error("offline"));
  show();
  expect(await screen.findByText(/could not join the register. EX-1: offline/)).toBeTruthy();
  expect(docs).toHaveLength(0);
  expect(usePlanStore.getState().keptCards).toEqual({});
});

it("AC-N5-5: one to look at is held only once a person said so", async () => {
  show();
  const row = await rowOf("look");
  expect(row.textContent).toMatch(/To look at, last seen \d+ days? ago/);
  // Someone writes in the register between the reading and the click.
  api.getDoc.mockImplementationOnce(async (id) => {
    const doc = structuredClone(docs.find((d) => d.id === id));
    docs[0]!.revision++;
    return doc;
  });
  fireEvent.click(within(row).getByRole("button", { name: "Still holds" }));
  await waitFor(() => expect(kept()[1]!.note).toEqual({ kind: "seen", on: dayOf(Date.now()) }));
  expect(api.updateDoc).toHaveBeenCalledTimes(2);
});

it("AC-N5-4: names the merge that broke one, and offers a task without creating it", async () => {
  show();
  await rowOf("look");
  const open = vi.spyOn(useModalStore.getState(), "open").mockImplementation(() => {});
  say({
    ...state,
    results: [{ key: "i1:AC-1", command: "bun test page", verdict: "broken", sha: "c", at: 1, good: "a", culprit: { sha: "bcd1234ef", title: "Third" }, output: "1 fail" }],
  });
  const row = await rowOf("broken");
  expect(row.textContent).toContain("Broken since “Third” (bcd1234).");
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(within(row).getByRole("button", { name: "Create a task" }));
  expect(open).toHaveBeenCalledWith("create-issue", expect.objectContaining({ project_id: "p-1", initial_title: "Broken promise: The page opens" }));
});

it("says that the commands wait for an agent", async () => {
  state = { ...state, held: true, waiting: 1 };
  show();
  expect(await screen.findByText("1 command waits: an agent works on this computer")).toBeTruthy();
});

it("withdraws only after a second click, and stops trying the command", async () => {
  state.results = [{ key: "i1:AC-1", command: "bun test page", verdict: "never", sha: "c", at: 1, good: null, culprit: null, output: "" }];
  show();
  const row = await rowOf("never");
  fireEvent.click(within(row).getByRole("button", { name: "Withdraw" }));
  expect(kept()[0]!.note.kind).toBe("none");
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Withdraw" }));
  await waitFor(() => expect(kept()[0]!.note.kind).toBe("withdrawn"));
  await waitFor(() => expect(host.watch).toHaveBeenLastCalledWith("ws", [], 15));
});

it("reads the register without the desktop app, and writes nothing", async () => {
  show();
  await waitFor(() => expect(docs).toHaveLength(1));
  cleanup();
  vi.clearAllMocks();
  usePlanStore.setState({ keptCards: {} });
  show(false);
  expect(await rowOf("look")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  expect(api.updateDoc).not.toHaveBeenCalled();
  expect(api.listIssues).not.toHaveBeenCalled();
});
