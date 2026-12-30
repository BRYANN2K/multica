import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { NavigationProvider } from "@multica/views/navigation";
import type { ForkOpenTicket } from "@shared/fork-tickets";
import { TrackerPage } from "./tracker-page";
import { useTrackerStore } from "./tracker-store";

vi.mock("../shared/open-tab", () => ({ openSettings: vi.fn(), followLink: vi.fn() }));
vi.mock("@/stores/tab-store", () => ({ useActiveGroup: () => null }));
vi.mock("@/stores/project-tabs", () => ({ currentProjectId: () => null }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<object>()),
  useWorkspacePaths: () => ({ issueDetail: (id: string) => `/acme/issues/${id}` }),
}));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getAgentName: () => "Robin" }) }));
vi.mock("@multica/views/editor", () => ({ ReadonlyContent: ({ content }: { content: string }) => <p>{content}</p> }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const createIssue = vi.hoisted(() => vi.fn());
vi.mock("@multica/core/issues/mutations", () => ({ useCreateIssue: () => ({ mutateAsync: createIssue }) }));

const ticket = (n: number, over: Partial<ForkOpenTicket> = {}): ForkOpenTicket => ({
  provider: "linear",
  source: "linear:ABC",
  id: `ABC-${n}`,
  url: `https://linear.app/acme/issue/ABC-${n}`,
  title: `Title ${n}`,
  description: `Text ${n}`,
  state: { id: "s1", name: "Todo", kind: "todo" },
  assignee: null,
  priority: "medium",
  mine: false,
  author: "noa",
  updatedAt: `2026-01-0${n}T00:00:00Z`,
  labels: [],
  pulls: [],
  ...over,
});
const noa = { id: "u2", name: "noa" };

const task = { id: "i1", identifier: "EX-1", title: "Wave", status: "building", project_id: "p1", updated_at: "", metadata: { "linear.ABC-4": "https://linear.app/acme/issue/ABC-4" } };
let known: { id: string; metadata: Record<string, string> }[] = [];
const statuses = [
  { key: "waiting", name: "Waiting", category: "backlog", parks_agent: true },
  { key: "building", name: "Building", category: "started", parks_agent: false },
].map((status, position) => ({ id: status.key, color: "gray", icon: "", position, archived_at: null, ...status }));
const workflow = {
  id: "w1",
  is_default: true,
  project_ids: [],
  steps: [
    { status_key: "waiting", handler: { type: "none" }, instructions: "" },
    { status_key: "building", handler: { type: "agent", id: "a1" }, instructions: "" },
  ],
};

const tickets = { accounts: vi.fn(), open: vi.fn(), take: vi.fn(async () => {}), choices: vi.fn(async () => ({ states: [], people: [] })) };
const api = {
  listProjects: async () => ({ projects: [{ id: "p1", title: "Shop", icon: null }], total: 1 }),
  listProjectResources: async () => ({ resources: [], total: 0 }),
  listIssues: async () => ({ issues: known, total: known.length }),
  listIssueStatuses: async () => ({ statuses, categories: [], total: statuses.length }),
  listIssueWorkflows: async () => ({ workflows: [workflow] }),
  setIssueMetadata: vi.fn(async (id: string, key: string, value: string) => {
    known = known.map((one) => (one.id === id ? { ...one, metadata: { ...one.metadata, [key]: value } } : one));
    return { metadata: known.find((one) => one.id === id)!.metadata };
  }),
  updateIssue: vi.fn(async () => ({})),
};

/** The address of the tab, followed by the router. */
function Tab({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const replace = (url: string) => void navigate(url, { replace: true });
  return (
    <NavigationProvider value={{ push: vi.fn(), replace, back: vi.fn(), pathname, searchParams: new URLSearchParams(), getShareableUrl: (url: string) => url } as never}>
      {children}
    </NavigationProvider>
  );
}

function show(path = "/acme/tracker") {
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <Tab>
            <TrackerPage />
          </Tab>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );
}
const read = async (title: string) => fireEvent.click(await screen.findByRole("button", { name: title }));
const check = async (id: string) => fireEvent.click(await screen.findByRole("checkbox", { name: `Choose ${id}` }));
const press = async (name: string) => {
  const button = await screen.findByRole<HTMLButtonElement>("button", { name });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
};

beforeEach(() => {
  vi.clearAllMocks();
  useTrackerStore.setState({ current: {}, checked: {} });
  setApiInstance(api as never);
  window.desktopAPI = { forkWorkbench: { tickets } } as never;
  tickets.accounts.mockResolvedValue({ linear: { id: "u1", name: "kim", teams: ["ABC"] }, linearError: null, github: null });
  tickets.open.mockResolvedValue({
    tickets: [ticket(1), ticket(2), ticket(3, { assignee: noa }), ticket(4)],
    errors: {},
    unread: [],
    cut: [],
  });
  let made = 10;
  known = [task];
  createIssue.mockImplementation(async (data: { title: string }) => {
    const issue = { ...data, id: `i${++made}`, identifier: `EX-${made}`, metadata: {} };
    known = [issue, ...known];
    return issue;
  });
});

it("sorts what is free, what others do and what is a task", async () => {
  show();
  expect(await screen.findByRole("button", { name: "To take 2" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Others 1" }));
  expect(await screen.findByRole("region", { name: "noa" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "In a task 1" }));
  expect(within(await screen.findByRole("region", { name: "Shop" })).getByRole("link", { name: /EX-1/ })).toBeTruthy();
});

it("makes a task that waits, links it, and goes on to the next one", async () => {
  show();
  await read("Title 2");
  await press("Create the task");
  await waitFor(() => expect(api.setIssueMetadata).toHaveBeenCalledWith("i11", "linear.ABC-2", "https://linear.app/acme/issue/ABC-2"));
  expect(createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: "Title 2", project_id: "p1", status: "waiting", suppress_run: true }));
  expect(createIssue.mock.calls[0]![0].description).toContain("> Text 2");
  // No agent was started, and nothing changed in Linear.
  expect(api.updateIssue).not.toHaveBeenCalled();
  expect(tickets.take).not.toHaveBeenCalled();
  expect(await screen.findByRole("button", { name: "To take 1" })).toBeTruthy();
  expect(await screen.findByRole("complementary", { name: "ABC-1" })).toBeTruthy();
});

it("makes one task of several, or one of each, and takes them when asked", async () => {
  show();
  await check("ABC-1");
  await check("ABC-2");
  fireEvent.click(screen.getByRole("checkbox", { name: /Assign it to me/ }));
  await press("Create a single task");
  await waitFor(() => expect(tickets.take).toHaveBeenCalledTimes(2));
  expect(createIssue).toHaveBeenCalledTimes(1);
  expect(api.setIssueMetadata).toHaveBeenCalledTimes(2);
});

it("asks before doing what somebody else does", async () => {
  show("/acme/tracker?view=others");
  await read("Title 3");
  expect(screen.queryByText(/Already with noa/)).toBeNull();
  await press("Create the task");
  expect(await screen.findByText(/Already with noa/)).toBeTruthy();
  expect(createIssue).not.toHaveBeenCalled();
});

it("says what failed, and keeps what was made", async () => {
  api.setIssueMetadata.mockRejectedValueOnce(new Error("offline"));
  show();
  await read("Title 1");
  await press("Create the task");
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Not everything went through: ABC-1", expect.anything()));
  expect(await screen.findByText("1 task created")).toBeTruthy();
});

it("moves with the keyboard, and checks", async () => {
  show();
  await read("Title 2");
  fireEvent.keyDown(screen.getByRole("button", { name: "Title 2" }), { key: "ArrowDown" });
  expect(document.activeElement?.textContent).toBe("Title 1");
  fireEvent.keyDown(document.activeElement!, { key: "x" });
  expect((await screen.findByRole("checkbox", { name: "Choose ABC-1" })).getAttribute("aria-checked")).toBe("true");
});

it("says what could not be read, and offers to connect", async () => {
  tickets.open.mockResolvedValue({ tickets: [], errors: { linear: "offline" }, unread: ["acme/site"], cut: [] });
  show();
  expect(await screen.findByText("Could not be read: acme/site")).toBeTruthy();
});

it("offers to connect a tracker", async () => {
  tickets.accounts.mockResolvedValue({ linear: null, linearError: null, github: null });
  show();
  expect(await screen.findByText("No tracker is connected")).toBeTruthy();
  expect(tickets.open).not.toHaveBeenCalled();
});
