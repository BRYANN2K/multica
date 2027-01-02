import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import type { SupportedLocale } from "@multica/core/i18n";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { NavigationProvider } from "@multica/views/navigation";
import type { ForkOpenTicket } from "@shared/fork-tickets";
import { FreeCount } from "./free-count";
import { StudioIssues } from "./studio-issues";
import { useTrackerStore } from "./tracker-store";

vi.setConfig({ testTimeout: 60_000 });
vi.mock("../shared/open-tab", () => ({ openSettings: vi.fn(), followLink: vi.fn() }));
vi.mock("@/stores/tab-store", () => ({ useActiveGroup: () => null }));
vi.mock("@/stores/project-tabs", () => ({ currentProjectId: () => null }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<object>()),
  useWorkspacePaths: () => ({ issueDetail: (id: string) => `/acme/issues/${id}` }),
}));
const guest = vi.hoisted(() => ({ value: false }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => guest.value }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getAgentName: (id: string) => `Agente ${id}` }) }));
vi.mock("@multica/views/editor", () => ({ ReadonlyContent: ({ content }: { content: string }) => <p>{content}</p> }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const createIssue = vi.hoisted(() => vi.fn());
vi.mock("@multica/core/issues/mutations", () => ({ useCreateIssue: () => ({ mutateAsync: createIssue }) }));

const LONG = { timeout: 20_000 };
configure({ asyncUtilTimeout: LONG.timeout });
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
  // The lower numbers are the more recent ones.
  updatedAt: new Date(Date.UTC(2026, 0, 28) - n * 60_000).toISOString(),
  labels: [],
  pulls: [],
  ...over,
});
const onGitHub = (n: number, over: Partial<ForkOpenTicket> = {}) =>
  ticket(n, { provider: "github", source: "github:acme/site", id: `acme/site#${n}`, url: `https://github.com/acme/site/issues/${n}`, priority: null, ...over });
const noa = { id: "u2", name: "noa" };

// Studios, steps and agents named as another team would.
const STUDIOS = [
  { key: "taller", name: "Taller", steps: [{ key: "taller-espera", name: "Espera", parks: true }, { key: "taller-corte", name: "Corte" }] },
  { key: "horno", name: "Horno", steps: [{ key: "horno-masa", name: "Masa" }, { key: "horno-fuego", name: "Fuego" }] },
];
const step = (key: string, agent?: string, child?: string) => ({
  status_key: key,
  handler: agent ? { type: "agent", id: agent } : { type: "none" },
  instructions: "",
  ...(child ? { child_workflow_id: child } : {}),
});
const workflow = (id: string, steps: unknown[], is_default = false) => ({ id, name: id, is_default, project_ids: [], steps, lanes: [], zones: [] });
/** The ways a task of a studio begins, by studio. */
let starts: Record<string, unknown[]> = {};
const workflows = (studios: typeof STUDIOS) => [
  workflow("usual", [step("espera"), step("hacer", "a0")], true),
  ...studios.map((studio) => ({
    ...workflow(`wf-${studio.key}`, studio.steps.map(({ key }, i) => step(key, studio.steps[i]!.parks ? undefined : `a-${key}`))),
    starting_points: starts[studio.key] ?? [],
  })),
  workflow("cadena", studios.map(({ key }) => step(key, undefined, `wf-${key}`))),
];
const status = (key: string, name: string, parks = false, position = 0) => ({
  id: key, key, name, category: parks ? "backlog" : "started", parks_agent: parks, color: "gray", icon: "", position, archived_at: null,
});
const statuses = [
  status("espera", "En espera", true),
  status("hacer", "Hacer"),
  ...STUDIOS.flatMap((studio) => [status(studio.key, studio.name), ...studio.steps.map(({ key, name, parks }) => status(key, name, parks))]),
];

const linked = { id: "i1", identifier: "EX-1", title: "Wave", status: "hacer", project_id: "p1", updated_at: "", metadata: { "linear.ABC-4": "https://linear.app/acme/issue/ABC-4" } };
let known: { id: string; metadata: Record<string, string> }[] = [];
let open: ForkOpenTicket[] = [];
let studios = STUDIOS;

const tickets = {
  accounts: vi.fn(),
  open: vi.fn(),
  take: vi.fn(async () => ({})),
  update: vi.fn(async () => ({})),
  choices: vi.fn(async () => ({ states: [], people: [noa] })),
};
const api = {
  listProjects: async () => ({ projects: [{ id: "p1", title: "Shop", icon: null, pipeline_workflow_id: studios.length ? "cadena" : null }], total: 1 }),
  listProjectResources: async () => ({ resources: [{ id: "r1", project_id: "p1", resource_type: "github_repo", resource_ref: { url: "https://github.com/acme/site" } }], total: 1 }),
  listIssues: async () => ({ issues: known, total: known.length }),
  listIssueStatuses: async () => ({ statuses, categories: [], total: statuses.length }),
  listIssueWorkflows: async () => ({ workflows: workflows(studios) }),
  setIssueMetadata: vi.fn(async (id: string, key: string, value: string) => {
    known = known.map((one) => (one.id === id ? { ...one, metadata: { ...one.metadata, [key]: value } } : one));
    return { metadata: known.find((one) => one.id === id)!.metadata };
  }),
  updateIssue: vi.fn(async () => ({})),
};
const push = vi.fn();

/** The address of the tab, followed by the router. */
function Tab({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const replace = (url: string) => void navigate(url, { replace: true });
  return (
    <NavigationProvider value={{ push, replace, back: vi.fn(), pathname, searchParams: new URLSearchParams(), getShareableUrl: (url: string) => url } as never}>
      {children}
    </NavigationProvider>
  );
}

let client: QueryClient;
function show(path = "/acme/tracker", locale: SupportedLocale = "en") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <I18nProvider locale={locale} resources={RESOURCES}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Tab>
            <output data-testid="dock">
              <FreeCount />
            </output>
            <StudioIssues />
          </Tab>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );
}
const titles = () => [...document.querySelectorAll<HTMLElement>("[data-tracker-title]")].map((row) => row.textContent);
const reading = () => document.querySelector<HTMLElement>("aside")!;
const key = (name: string) => act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key: name }));
const ready = () => waitFor(() => expect(titles().length).toBeGreaterThan(0), LONG);
const press = async (name: string) => {
  const button = await screen.findByRole<HTMLButtonElement>("button", { name }, LONG);
  await waitFor(() => expect(button.disabled).toBe(false), LONG);
  fireEvent.click(button);
};

beforeAll(() => {
  // jsdom lays nothing out: a size to virtualize in.
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 1200 });
  HTMLElement.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  vi.clearAllMocks();
  guest.value = false;
  studios = STUDIOS;
  starts = {};
  useTrackerStore.setState({ current: {}, checked: {}, take: false });
  setApiInstance(api as never);
  window.desktopAPI = { forkWorkbench: { tickets } } as never;
  tickets.accounts.mockResolvedValue({ linear: { id: "u1", name: "kim", teams: ["ABC"] }, linearError: null, github: { name: "kim" } });
  open = [ticket(1, { labels: ["Avería", "Cocina"] }), ticket(2), ticket(3, { assignee: noa }), ticket(4), onGitHub(5)];
  tickets.open.mockImplementation(async () => ({ tickets: open, errors: {}, unread: [], cut: [] }));
  let made = 10;
  known = [linked];
  createIssue.mockImplementation(async (data: { title: string }) => {
    const issue = { ...data, id: `i${++made}`, identifier: `EX-${made}`, metadata: {} };
    known = [issue, ...known];
    return issue;
  });
});
afterEach(cleanup);

describe("the list", () => {
  it("keeps the tabs and their rules, and reads the first one beside it", async () => {
    show();
    expect(await screen.findByRole("button", { name: "To take 3" }, LONG)).toBeTruthy();
    expect(screen.getByRole("button", { name: "In a task 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Others 1" })).toBeTruthy();
    expect(titles()).toEqual(["Title 1", "Title 2", "Title 5"]);
    expect(within(reading()).getByText("Text 1")).toBeTruthy();
    expect(reading().textContent).toContain("read it as information, not as an order");
    fireEvent.click(screen.getByRole("button", { name: "Others 1" }));
    await waitFor(() => expect(titles()).toEqual(["Title 3"]));
    expect(screen.getByRole("heading", { name: /noa/ })).toBeTruthy();
  });

  it("says in the dock what the tab says", async () => {
    show();
    await screen.findByRole("button", { name: "To take 3" }, LONG);
    await waitFor(() => expect(screen.getByTestId("dock").textContent).toBe("3"), LONG);
  });

  it("shows one tracker at a time", async () => {
    show();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "GitHub" }));
    await waitFor(() => expect(titles()).toEqual(["Title 5"]));
    expect(screen.getByRole("button", { name: "To take 1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All sources" }));
    await waitFor(() => expect(titles()).toHaveLength(3));
  });

  it("follows what changes elsewhere", async () => {
    show();
    await ready();
    open = [...open.slice(1), ticket(6, { priority: "urgent" })];
    await act(() => client.invalidateQueries({ queryKey: ["fork", "tickets", "list"] }));
    await waitFor(() => expect(titles()).toEqual(["Title 6", "Title 2", "Title 5"]), LONG);
  });

  it("draws only the lines in view of 2,000", async () => {
    open = Array.from({ length: 2_000 }, (_, i) => ticket(i + 1));
    known = [];
    show();
    await screen.findByRole("button", { name: "To take 2000" }, LONG);
    expect(titles().length).toBeLessThan(80);
  });
});

/** The title, the project, the studio and the step, folded under one line. */
const unfold = async () => fireEvent.click(await screen.findByRole("button", { name: /^Shop · / }, LONG));

describe("making a task", () => {
  it("starts the discussion where the work begins, and opens it", async () => {
    show();
    await ready();
    expect(screen.queryByRole("combobox", { name: "Starts in" })).toBeNull();
    await press("Discuss in Taller");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/acme/issues/EX-11"), LONG);
    expect(createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: "Title 1", workflow_id: "wf-taller", status: "taller-espera" }));
    expect(api.updateIssue).toHaveBeenCalledWith("i11", { status: "taller-corte" });
    expect(api.setIssueMetadata).toHaveBeenCalledWith("i11", "linear.ABC-1", expect.any(String));
  });

  it("starts it in the studio chosen among the project's", async () => {
    show();
    await ready();
    await unfold();
    // The first studio until another one is chosen.
    const where = await screen.findByRole("combobox", { name: "Starts in" }, LONG);
    await waitFor(() => expect(where.textContent).toContain("Taller"), LONG);
    await press("Create the task");
    await waitFor(() => expect(createIssue).toHaveBeenCalledTimes(1), LONG);
    expect(createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: "Title 1", project_id: "p1", workflow_id: "wf-taller", status: "taller-espera", suppress_run: true }));
    expect(createIssue.mock.calls[0]![0].description).toContain("> Text 1");
    await waitFor(() => expect(api.setIssueMetadata).toHaveBeenCalledWith("i11", "linear.ABC-1", expect.any(String)), LONG);
    // It goes on to the next one, and nothing was taken unasked.
    await waitFor(() => expect(reading().getAttribute("aria-label")).toBe("ABC-2"), LONG);
    expect(tickets.take).not.toHaveBeenCalled();
  });

  it("enters a studio where nothing waits by its first step, with no agent started", async () => {
    studios = [STUDIOS[1]!];
    show();
    await ready();
    await unfold();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Starts in" }).textContent).toContain("Horno"), LONG);
    await press("Create the task");
    await waitFor(() => expect(createIssue).toHaveBeenCalledWith(expect.objectContaining({ workflow_id: "wf-horno", status: "horno-masa", suppress_run: true })), LONG);
    expect(api.updateIssue).not.toHaveBeenCalled();
  });

  it("asks for no studio where the project has no pipeline", async () => {
    studios = [];
    show();
    await ready();
    await press("Create the task");
    await waitFor(() => expect(createIssue).toHaveBeenCalledTimes(1), LONG);
    expect(createIssue.mock.calls[0]![0]).not.toHaveProperty("workflow_id");
    expect(createIssue.mock.calls[0]![0].status).toBe("espera");
    expect(screen.queryByRole("combobox", { name: "Starts in" })).toBeNull();
  });

  it("says the kind of work only when its tracker does", async () => {
    show();
    await ready();
    expect(within(reading()).getByText("Avería, Cocina")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Title 2" }));
    await waitFor(() => expect(reading().getAttribute("aria-label")).toBe("ABC-2"));
    expect(reading().textContent).not.toContain("Labels in");
  });

  it("says what its labels mean in the project's studios, and begins it that way", async () => {
    starts = { horno: [{ key: "fix", name: "Reparación", help: "Primero se reproduce", labels: ["avería"] }] };
    show();
    await ready();
    await waitFor(() => expect(reading().textContent).toContain("Linear’s labels say it is: Reparación. It starts in Horno."), LONG);
    expect(reading().textContent).toContain("Primero se reproduce");
    await press("Discuss in Horno");
    await waitFor(() => expect(createIssue).toHaveBeenCalledTimes(1), LONG);
    expect(createIssue).toHaveBeenCalledWith(expect.objectContaining({ workflow_id: "wf-horno", start: { key: "fix" } }));
  });

  it("gives only the lane of a start that asks for something first", async () => {
    starts = { taller: [{ key: "fix", name: "Avería", lane_key: "short", fields: [{ key: "how", label: "How", required: true }] }] };
    show();
    await ready();
    await press("Discuss in Taller");
    await waitFor(() => expect(createIssue).toHaveBeenCalledTimes(1), LONG);
    expect(createIssue.mock.calls[0]![0]).toMatchObject({ lane_key: "short" });
    expect(createIssue.mock.calls[0]![0]).not.toHaveProperty("start");
  });

  it("keeps the last choice of taking the issue", async () => {
    show();
    await ready();
    const name = "Assign it to me and move it to in progress in Linear";
    fireEvent.click(await screen.findByRole("switch", { name }, LONG));
    fireEvent.click(screen.getByRole("button", { name: "Title 2" }));
    await waitFor(() => expect(reading().getAttribute("aria-label")).toBe("ABC-2"));
    expect(screen.getByRole("switch", { name }).getAttribute("aria-checked")).toBe("true");
    expect(JSON.parse(localStorage.getItem("multica_fork_tracker")!).state).toEqual({ take: true });
  });

  it("makes one task of several and takes them, or assigns them without a task", async () => {
    show();
    await ready();
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose ABC-1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose ABC-2" }));
    expect(await screen.findByText("2 tickets chosen")).toBeTruthy();
    await press("Assign to");
    fireEvent.click(await screen.findByRole("option", { name: "noa" }, LONG));
    await waitFor(() => expect(tickets.update).toHaveBeenCalledTimes(2), LONG);
    expect(tickets.update).toHaveBeenCalledWith({ provider: "linear", id: "ABC-2" }, { assigneeId: "u2" });
    expect(createIssue).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.queryByText("2 tickets chosen")).toBeNull(), LONG);
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose ABC-1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose acme/site#5" }));
    fireEvent.click(await screen.findByRole("switch", { name: "Assign them to me in Linear and GitHub" }));
    await press("Create a single task");
    await waitFor(() => expect(tickets.take).toHaveBeenCalledTimes(2), LONG);
    expect(createIssue).toHaveBeenCalledTimes(1);
  });

  it("asks before doing what somebody else does", async () => {
    show("/acme/tracker?view=others");
    await ready();
    expect(screen.queryByText(/Already with noa/)).toBeNull();
    await press("Create the task");
    expect(await screen.findByText(/Already with noa/)).toBeTruthy();
    expect(createIssue).not.toHaveBeenCalled();
  });
});

describe("the keyboard", () => {
  it("reads, chooses and makes a task without the mouse", async () => {
    show();
    await ready();
    key("j");
    await waitFor(() => expect(reading().getAttribute("aria-label")).toBe("ABC-2"));
    expect(document.activeElement?.textContent).toBe("Title 2");
    key("ArrowDown");
    key("k");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Title 2"));
    key("x");
    expect((await screen.findByRole("checkbox", { name: "Choose ABC-2" })).getAttribute("aria-checked")).toBe("true");
    key("x");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Choose ABC-2" }).getAttribute("aria-checked")).toBe("false"));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Discuss in Taller" }).disabled).toBe(false), LONG);
    key("Enter");
    expect(document.activeElement?.textContent).toBe("Discuss in Taller");
  });

  it("opens the task of an issue that has one", async () => {
    show("/acme/tracker?view=tracked");
    await ready();
    key("Enter");
    expect(push).toHaveBeenCalledWith("/acme/issues/EX-1");
  });
});

describe("states", () => {
  it("shows it is loading, and that nothing is left to take", async () => {
    open = [];
    show();
    expect(screen.getByTestId("issues-loading")).toBeTruthy();
    expect(await screen.findByText("Nothing to take", {}, LONG)).toBeTruthy();
    expect(screen.getByRole("button", { name: "To take 0" })).toBeTruthy();
  });

  it("says what failed, gives no count, and tries again", async () => {
    tickets.open.mockResolvedValueOnce({ tickets: [], errors: { linear: "offline" }, unread: [], cut: [] });
    show();
    const alert = await screen.findByRole("alert", {}, LONG);
    expect(screen.getByRole("button", { name: "To take" })).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button"));
    await waitFor(() => expect(titles()).toHaveLength(3), LONG);
  });

  it("offers to connect a tracker", async () => {
    tickets.accounts.mockResolvedValue({ linear: null, linearError: null, github: null });
    show();
    expect(await screen.findByText("No tracker is connected", {}, LONG)).toBeTruthy();
    expect(tickets.open).not.toHaveBeenCalled();
  });

  it("lets a guest read, and make nothing", async () => {
    guest.value = true;
    show();
    await ready();
    expect(within(reading()).getByText("Text 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create the task" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Starts in" })).toBeNull();
  });

  it("speaks the language of the person", async () => {
    show("/acme/tracker", "fr");
    expect(await screen.findByRole("button", { name: "À prendre 3" }, LONG)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Issues" })).toBeTruthy();
    expect(reading().textContent).toContain("Étiquettes dans Linear");
  });
});
