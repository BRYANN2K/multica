// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@multica/core/api";
import { STEP_VIEWS, type StepView } from "@multica/core/factory/step-view";
import type { SupportedLocale } from "@multica/core/i18n";
import { useModalStore } from "@multica/core/modals";
import { useState } from "react";
import { getTestResources } from "../../test/i18n";
import type { IssueCode } from "../../platform/issue-code";
import type { PlanHost } from "../../projects/components/plan/plan-host";
import { FixtureWorkspace, NO_CODE_HOST } from "./fixture-workspace";
import { fixtureApi, fixtureData, type FixtureOptions, type FixtureStep } from "./fixtures";
import { TaskCentre } from "./task-view";
import { TASK_VIEWS } from "./views";

// The real editors are ProseMirror; what is typed reaches the same callbacks.
vi.mock("../../editor", async (original) => {
  const actual = await original<typeof import("../../editor")>();
  return {
    ...actual,
    ContentEditor: ({ value, onUpdate }: { value?: string; onUpdate?: (text: string, base: string) => void }) => (
      <textarea aria-label="description editor" defaultValue={value} onChange={(e) => onUpdate?.(e.target.value, value ?? "")} />
    ),
    ReadonlyContent: ({ content }: { content: string }) => <div data-testid="readonly">{content}</div>,
  };
});

afterEach(cleanup);

const never = () => new Promise<never>(() => {});
const refuse = () => {
  throw new Error("refused");
};

interface Mounted {
  sheet?: boolean;
  look?: string | null;
  overrides?: Record<string, (...args: never[]) => unknown>;
  host?: IssueCode;
  planHost?: PlanHost;
  locale?: SupportedLocale;
  onLook?: (key: string | null) => void;
}

function mount(options: FixtureOptions = {}, mounted: Mounted = {}) {
  const api = fixtureApi(fixtureData(options), mounted.overrides);
  const called = new Set<string>();
  const spied = new Proxy(api, {
    get(target, prop) {
      if (typeof prop === "string") called.add(prop);
      return Reflect.get(target, prop);
    },
  });
  const onLook = vi.fn(mounted.onLook);
  const onSheet = vi.fn();
  function Centre() {
    const [sheet, setSheet] = useState(!!mounted.sheet);
    const [look, setLook] = useState<string | null>(mounted.look ?? null);
    return (
      <TaskCentre
        issueId="issue-1"
        lookedAt={look}
        onLook={(key) => {
          onLook(key);
          setLook(key);
        }}
        sheet={sheet}
        onSheetChange={(open) => {
          onSheet(open);
          setSheet(open);
        }}
      />
    );
  }
  const view = render(
    <FixtureWorkspace
      api={spied}
      locale={mounted.locale ?? "en"}
      resources={getTestResources(mounted.locale ?? "en")}
      host={mounted.host}
      planHost={mounted.planHost}
    >
      <Centre />
    </FixtureWorkspace>,
  );
  return { ...view, onLook, onSheet, called };
}

const shownKind = async (container: HTMLElement) =>
  waitFor(() => {
    const kind = container.querySelector("[data-view]")?.getAttribute("data-view");
    expect(kind).toBeTruthy();
    return kind;
  });

/** A task on a step set to `view`. */
const on = (view: StepView | string, more: FixtureOptions = {}): FixtureOptions => ({
  steps: [{ key: "one", name: "First step", view }],
  status: "one",
  ...more,
});

const BRANCHES: PlanHost = {
  readBranches: async () => ({
    here: true,
    offline: null,
    readAt: 0,
    branches: [
      { name: "trunk", commit: "1".repeat(40), at: 0, behind: null },
      { name: "live", commit: "2".repeat(40), at: 0, behind: { pulls: [{ number: 7, title: "Synthetic change" }], others: 0 } },
    ],
  }),
};

interface States {
  loading: { options?: FixtureOptions; overrides: Mounted["overrides"] };
  empty: { options: FixtureOptions; says: RegExp; planHost?: PlanHost };
  failed: { options?: FixtureOptions; overrides: Mounted["overrides"] };
  shows: { options?: FixtureOptions; says: RegExp };
}

const CASES: Record<StepView, States> = {
  document: {
    loading: { overrides: { listTimeline: never } },
    empty: { options: { description: "", pull: null, verdicts: false }, says: /Nothing was delivered yet/ },
    failed: { overrides: { listTimeline: refuse } },
    shows: { says: /The request, the criteria and what this task delivered/ },
  },
  changes: {
    loading: { overrides: { listTasksByIssue: never } },
    empty: { options: { runs: false, pull: null }, says: /No file has changed yet/ },
    failed: { overrides: { listTasksByIssue: refuse, listIssuePullRequests: refuse } },
    shows: { says: /go test/ },
  },
  criteria: {
    loading: { overrides: { listTimeline: never } },
    empty: { options: { description: "No table here.", verdicts: false }, says: /This task states no criteria/ },
    failed: { overrides: { listTimeline: refuse } },
    shows: { says: /Everything works from the keyboard/ },
  },
  preview: {
    loading: { overrides: { listIssueEnvironments: never } },
    empty: { options: { environments: false }, says: /No environment is running/ },
    failed: { overrides: { listIssueEnvironments: refuse } },
    shows: { says: /What to try/ },
  },
  review: {
    loading: { overrides: { listIssuePullRequests: never } },
    empty: { options: { pull: null }, says: /No pull request is linked/ },
    failed: { overrides: { listIssuePullRequests: refuse } },
    shows: { says: /Decided by Ada, without you/ },
  },
  release: {
    loading: { overrides: { listProjectResources: never } },
    empty: { options: {}, says: /Branches are read by the desktop app/ },
    failed: { overrides: { listProjectResources: refuse } },
    shows: { says: /Synthetic change/ },
  },
  dossier: {
    loading: { overrides: { getIssueDossier: never } },
    empty: { options: {}, says: /This task has no dossier/ },
    failed: {
      overrides: {
        getIssueDossier: () => {
          throw new ApiError("refused", 400, "Bad Request");
        },
      },
    },
    shows: { options: { description: "Ask\n\n## One part {#one}\n\nIts words." }, says: /Its words/ },
  },
  canvas: {
    loading: { overrides: { listProjectResources: never } },
    empty: { options: {}, says: /No design canvas is linked/ },
    failed: { overrides: { listProjectResources: refuse } },
    shows: { options: { canvasUrl: "https://canvas.example.com/c/demo_1" }, says: /Open canvas/ },
  },
};

describe.each(STEP_VIEWS)("the %s view", (kind) => {
  const cases = CASES[kind];
  const planHost = kind === "release" ? BRANCHES : undefined;

  it("is drawn for a step set to it", async () => {
    const { container } = mount(on(kind, cases.shows.options), { planHost });
    expect(await shownKind(container)).toBe(kind);
    expect((await screen.findAllByText(cases.shows.says)).length).toBeGreaterThan(0);
  });

  it("says it is loading", async () => {
    mount(on(kind, cases.loading.options), { overrides: cases.loading.overrides, planHost });
    expect(await screen.findByRole("status", { name: "Loading" })).toBeDefined();
  });

  it("says why it has nothing to show", async () => {
    mount(on(kind, cases.empty.options), { planHost: cases.empty.planHost });
    expect(await screen.findByText(cases.empty.says)).toBeDefined();
  });

  it("says it could not load and offers to try again", async () => {
    const { container } = mount(on(kind, cases.failed.options), { overrides: cases.failed.overrides, planHost });
    expect((await screen.findAllByRole("alert", {}, { timeout: 3000 })).length).toBeGreaterThan(0);
    expect(within(container).getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });
});

it("draws one view for every known kind", () => {
  expect(Object.keys(TASK_VIEWS).sort()).toEqual([...STEP_VIEWS].sort());
});

describe("which view a step opens", () => {
  it("shows the document for a kind of a newer server", async () => {
    const { container } = mount(on("hologram"));
    expect(await shownKind(container)).toBe("document");
  });

  it.each([
    ["no pull request", null, "document"],
    ["a draft pull request", "draft", "document"],
    ["a merged pull request", "merged", "document"],
    ["an open pull request", "open", "review"],
  ] as const)("without a setting and with %s", async (_, pull, kind) => {
    const { container } = mount({ steps: [{ key: "one", name: "First step" }], status: "one", pull });
    expect(await shownKind(container)).toBe(kind);
  });

  it("shows the dossier of a task whose description is one", async () => {
    const { container } = mount({ steps: [{ key: "one", name: "First step" }], status: "one", pull: null, description: "## Teil {#teil}\n\nWorte" });
    expect(await shownKind(container)).toBe("dossier");
  });

  it("waits for the project before deciding, and says when it cannot be read", async () => {
    const waiting = mount({ steps: [{ key: "one", name: "First step" }], status: "one" }, { overrides: { listProjects: never } });
    expect(await screen.findByRole("status", { name: "Loading" })).toBeDefined();
    expect(waiting.called.has("listIssuePullRequests")).toBe(false);
    cleanup();
    mount(on("criteria"), { overrides: { listProjects: refuse } });
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toBeDefined();
  });

  it("keeps a guest on the document after the sheet has read the pull requests", async () => {
    const { container } = mount({ steps: [{ key: "one", name: "First step" }], status: "one", role: "guest" }, { sheet: true });
    await screen.findByTestId("task-sheet");
    await screen.findByText("4 criteria", { exact: false }).catch(() => screen.findByText("Criteria"));
    act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    expect(await shownKind(container)).toBe("document");
  });
});

it("opens the review of an automation's task with what it found", async () => {
  mount(on("review", { foundBy: "Nightly watch", foundSeverity: "high", description: "A library has a known flaw." }));
  expect(await screen.findByText("What was found")).toBeDefined();
  expect(screen.getByText("High")).toBeDefined();
  expect(screen.getByText("A library has a known flaw.")).toBeDefined();
  expect(screen.getByText(/Found by Nightly watch\. The detail stays here/)).toBeDefined();
});

describe("what an agent tried beyond the criteria", () => {
  const CASES_TRIED = [
    { criterion: "An order cancelled in between", result: "pass", note: "The bill leaves it out" },
    { criterion: "Two people bill at once" },
    { criterion: "Turn the tablet while signing", result: "fail", note: "The signature is lost", blocking: true },
    { criterion: "Written on another step", result: "pass", status_key: "elsewhere" },
  ];

  it("stands beside the criteria, with what is left to play", async () => {
    mount(on("criteria", { cases: CASES_TRIED }));
    const box = await screen.findByRole("region", { name: "Surprise cases" });
    expect(box.textContent).toContain("2 of 3");
    expect(box.textContent).toContain("Two people bill at onceTo play");
    expect(box.textContent).not.toContain("another step");
  });

  it("is not shown when nothing was tried", async () => {
    mount(on("criteria"));
    await screen.findByText("Criteria, tried for real");
    expect(screen.queryByRole("region", { name: "Surprise cases" })).toBeNull();
  });

  it.each([
    ["while the agent works", true, ["Met", "In progress", "To play"]],
    ["not once its run ended", false, ["Met", "Not checked", "Not checked"]],
  ])("says which criterion is being played, %s", async (_, running, expected) => {
    mount(on("criteria", { running, results: [{ criterion: "AC-1", result: "pass" }, { criterion: "AC-2", result: "running" }] }));
    await screen.findByText("Criteria, tried for real");
    const verdict = (id: string) => document.querySelector(`[data-criterion="${id}"] button > span:last-child`)?.textContent;
    await waitFor(() => expect(["AC-1", "AC-2", "AC-3"].map(verdict)).toEqual(expected));
  });

  it("takes the place of what to try once something broke", async () => {
    mount(on("preview", { cases: [...CASES_TRIED, { kind: "annoyance", criterion: "Clear is too close to Confirm" }] }));
    const box = await screen.findByRole("region", { name: "What Blue broke" });
    expect(box.textContent).toMatch(/1 to look at.*Turn the tablet while signing.*The signature is lost.*Blocks.*An order cancelled/);
    expect(screen.getByRole("region", { name: "What annoys" }).textContent).toContain("Clear is too close");
    expect(screen.queryByRole("region", { name: "What to try" })).toBeNull();
  });
});

it("says of a sandbox only what its repository declares", async () => {
  const first = mount(on("preview", { declared: { alone: true, data: "Demo data" } }));
  const box = await screen.findByRole("region", { name: "This sandbox" });
  expect(box.textContent).toMatch(/Ready.*This task alone.*Demo data/);
  first.unmount();
  mount(on("preview"));
  await screen.findByRole("region", { name: "What to try" });
  expect(screen.queryByRole("region", { name: /This (sandbox|environment)/ })).toBeNull();
});

describe("the review", () => {
  it("opens on the one sentence the agent wrote, and counts the cases played", async () => {
    mount(on("review", { metadata: { user_change: "The button stays with the person." }, cases: [{ criterion: "Twice", result: "pass" }, { criterion: "Later" }] }));
    expect((await screen.findByRole("region", { name: "What changes for the user" })).textContent).toContain("The button stays with the person.");
    await waitFor(() => expect(screen.getByRole("region", { name: "Criteria" }).textContent).toContain("1 surprise case played"));
  });

  it("names what changed and what was verified for a finding, in two boxes", async () => {
    mount(on("review", { foundBy: "Nightly watch", foundSeverity: "high", description: "A library has a known flaw.\n\nThe whole story." }));
    expect(await screen.findByRole("region", { name: "What changed" })).toBeDefined();
    expect(screen.getByRole("region", { name: "Verified" })).toBeDefined();
    expect(screen.queryByText("The whole story.")).toBeNull();
    expect(screen.getByRole("button", { name: "Read the detail" })).toBeDefined();
  });
});

describe("a step looked at after the fact", () => {
  const steps: FixtureStep[] = [
    { key: "check", name: "Check it", view: "criteria" },
    { key: "plain", name: "Plain one" },
    { key: "read", name: "Read it", view: "review" },
    { key: "last", name: "Where it is" },
  ];

  it("says so, offers the way back and changes nothing", async () => {
    const { onLook, container } = mount({ steps, status: "last" }, { look: "check" });
    expect(await screen.findByText("Check it, done")).toBeDefined();
    fireEvent.click(await screen.findByRole("button", { name: /A confirmed order offers/ }));
    expect(screen.queryByRole("button", { name: /^(Met|Not met)$/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Where it is" }));
    expect(onLook).toHaveBeenLastCalledWith(null);
    // The button left with the line; the keyboard goes on from the view.
    expect(document.activeElement).toBe(container.querySelector("[data-slot=task-centre]"));
    await waitFor(() => expect(container.querySelector("[data-view]")?.getAttribute("data-view")).toBe("review"));
  });

  it("keeps verdict buttons on the step the task is on", async () => {
    mount({ steps, status: "check" });
    fireEvent.click(await screen.findByRole("button", { name: /An order not yet confirmed/ }));
    expect(await screen.findByRole("group", { name: /verdict/i })).toBeDefined();
  });

  it("has no data rule: a step without a setting is the document, read only", async () => {
    const { container } = mount({ steps, status: "last" }, { look: "plain" });
    expect(await shownKind(container)).toBe("document");
    expect(await screen.findByText("Plain one, done")).toBeDefined();
    expect(screen.queryByLabelText("description editor")).toBeNull();
  });

  it("keeps the branch line of a past release and offers no promotion", async () => {
    const planHost: PlanHost = {
      readBranches: async () => ({
        here: true,
        offline: null,
        readAt: 0,
        branches: [
          { name: "trunk", commit: "1".repeat(40), at: 0, behind: null },
          { name: "middle", commit: "2".repeat(40), at: 0, behind: { pulls: [{ number: 7, title: "Synthetic change" }], others: 0 } },
          { name: "live", commit: "3".repeat(40), at: 0, behind: { pulls: [], others: 0 } },
        ],
      }),
    };
    const release = [...steps, { key: "out", name: "Sent", view: "release" }, { key: "end", name: "Ended" }];
    mount({ steps: release, status: "out" }, { planHost });
    expect(await screen.findByRole("button", { name: /Promote/ })).toBeDefined();
    cleanup();
    mount({ steps: release, status: "end" }, { look: "out", planHost });
    expect(await screen.findByTestId("release-line")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Promote/ })).toBeNull();
  });

  it("offers no merge or send back on a past review", async () => {
    mount({ steps, status: "last" }, { look: "read" });
    expect(await screen.findByText("Decided by Ada, without you")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Send back with a comment" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Open the pull request/ })).toBeNull();
  });
});

describe("a guest", () => {
  it.each(["changes", "preview", "review", "release"] as const)("is told %s is not theirs, and nothing of it is asked", async (kind) => {
    const { called } = mount(on(kind, { role: "guest" }), { planHost: BRANCHES });
    expect(await screen.findByText(/Guests see the request and the criteria/)).toBeDefined();
    for (const name of ["listTasksByIssue", "listIssueEnvironments", "listIssuePullRequests", "listRunFileChanges"])
      expect(called.has(name)).toBe(false);
  });

  it("reads the document and the criteria without writing them", async () => {
    mount(on("document", { role: "guest" }));
    expect(await screen.findByText(/A confirmed order offers to start/)).toBeDefined();
    expect(screen.queryByLabelText("description editor")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /A confirmed order offers to create/ }));
    expect(screen.queryByRole("group", { name: /verdict/i })).toBeNull();
  });

  it("gets a sheet with nothing to change", async () => {
    const { called } = mount({ role: "guest" }, { sheet: true });
    const sheet = await screen.findByTestId("task-sheet");
    expect(await within(sheet).findByText("Guests can view and comment, but cannot change issue properties.", { exact: false })).toBeDefined();
    expect(within(sheet).queryByLabelText("description editor")).toBeNull();
    expect(within(sheet).queryByRole("region", { name: "Runs" })).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "More actions" })).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "Add sub-issue" })).toBeNull();
    // Runs and environments are never asked. Pull request heads are, by the
    // criteria, as on the task page.
    expect([...called].filter((name) => /Tasks|Environments/.test(name))).toEqual([]);
    expect(within(sheet).queryByRole("button", { name: "Pull requests" })).toBeNull();
  });
});

describe("who is looking is not known yet", () => {
  it("draws and asks nothing of a member until it is", async () => {
    const { called, container } = mount(on("changes", { role: "guest" }), { overrides: { listMembers: never } });
    expect(await screen.findByRole("status", { name: "Loading" })).toBeDefined();
    expect(container.querySelector("[data-view]")).toBeNull();
    expect(called.has("listTasksByIssue")).toBe(false);
  });
});

describe("the task sheet", () => {
  it("holds the task's parts and its properties, links, runs and actions", async () => {
    const chips: IssueCode = { ...NO_CODE_HOST, TicketChips: () => <div>host chips</div> };
    mount({}, { sheet: true, host: chips });
    const sheet = await screen.findByTestId("task-sheet");
    for (const name of ["Request", "Path through the studios", "Sub-issues", "Deliverables", "Activity", "Properties", "Links", "Actions"])
      expect(await within(sheet).findByRole("region", { name })).toBeDefined();
    expect(within(sheet).getByText("host chips")).toBeDefined();
    expect(await within(sheet).findByText("4 criteria", { exact: false }).catch(() => within(sheet).findByText("Criteria"))).toBeDefined();
    for (const label of ["Step", "Held by", "Lane", "Priority", "Project", "Start date", "Due date", "Labels", "Parent", "Waiting on", "Returns"])
      expect(within(sheet).getAllByText(label).length).toBeGreaterThan(0);
    expect(await within(sheet).findByText("2 comments, in the chat")).toBeDefined();
  });

  it("saves the request through the task's own write", async () => {
    const updateIssue = vi.fn((_: string, patch: Record<string, unknown>) => ({ ...fixtureData().issue, ...patch }));
    mount({ description: "Plain request." }, { sheet: true, overrides: { updateIssue } });
    fireEvent.change(await screen.findByLabelText("description editor"), { target: { value: "Changed request." } });
    await waitFor(() => expect(updateIssue).toHaveBeenCalled());
    expect(updateIssue.mock.calls[0]?.[1]).toMatchObject({ description: "Changed request." });
  });

  it("opens the task page's own dialogs for a parent and a sub-task", async () => {
    const open = vi.fn();
    useModalStore.setState({ open });
    mount({}, { sheet: true, overrides: { getIssue: () => ({ ...fixtureData().issue, parent_issue_id: null }) } });
    const sheet = await screen.findByTestId("task-sheet");
    fireEvent.click(await within(within(sheet).getByRole("region", { name: "Links" })).findByRole("button", { name: "None" }));
    fireEvent.click(await within(sheet).findByRole("button", { name: "Add sub-issue" }));
    expect(open.mock.calls.map((call) => call[0])).toEqual(["issue-set-parent", "create-issue"]);
  });

  it("subscribes through the task page's own write", async () => {
    const subscribeToIssue = vi.fn(() => ({}));
    mount({}, { sheet: true, overrides: { subscribeToIssue } });
    fireEvent.click(await screen.findByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(subscribeToIssue).toHaveBeenCalled());
  });
});

describe("keys", () => {
  it("opens and closes the sheet with ⌘I, and leaves it then the past step with Escape", async () => {
    const { onSheet, onLook } = mount(on("criteria"), { look: "one" });
    await screen.findByText("Criteria, tried for real");
    act(() => void fireEvent.keyDown(window, { key: "i", metaKey: true }));
    expect(onSheet).toHaveBeenLastCalledWith(true);
    act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    expect(onSheet).toHaveBeenLastCalledWith(false);
    act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    expect(onLook).toHaveBeenLastCalledWith(null);
  });

  it("leaves typing its own keys", async () => {
    const { onSheet } = mount(on("document"));
    const editor = await screen.findByLabelText("description editor");
    fireEvent.keyDown(editor, { key: "i", metaKey: true });
    expect(onSheet).not.toHaveBeenCalled();
  });
});

// Nothing is read from a name, a position or a language: a workspace named,
// ordered and counted otherwise gets the views its steps ask for.
const OTHER: { key: string; name: string; steps: FixtureStep[] }[] = [
  { key: "z7", name: "Lancement", steps: [{ key: "x1", name: "Bilan", view: "release" }] },
  { key: "q2", name: "構想", steps: [{ key: "x2", name: "下書き" }, { key: "x3", name: "確認", view: "preview" }] },
  {
    key: "m4",
    name: "Werkstatt",
    steps: [
      { key: "review", name: "Entwurf", view: "criteria" },
      { key: "y1", name: "Bauen", view: "review" },
      { key: "y2", name: "Prüfen", view: "changes" },
      // Its name says "look at it": with no setting it is still the document.
      { key: "y3", name: "Ansehen" },
      { key: "y4", name: "Freigeben", view: "document" },
      { key: "y5", name: "Senden", view: "release" },
      { key: "y6", name: "Lernen", view: "preview" },
    ],
  },
];

describe.each(OTHER)("the studio $name, with $steps.length steps", (studio) => {
  const studios = OTHER.map((s) => ({ ...s, icon: "hammer", color: "#22c55e" }));
  const steps = studios.find((s) => s.key === studio.key)!.steps;

  it.each(steps)("opens $name by its setting, and says the workspace's own name", async (step) => {
    const { container } = mount({ studios, steps, status: step.key, pull: null, agentNames: ["Zoë"] }, { planHost: BRANCHES });
    expect(await shownKind(container)).toBe(step.view ?? "document");
    if ((step.view ?? "document") === "document") expect(await screen.findByRole("heading", { name: step.name })).toBeDefined();
  });

  it("lists the workspace's studios in their order", async () => {
    mount({ studios, steps, status: steps[0]!.key, pull: null }, { sheet: true });
    const path = await screen.findByRole("region", { name: "Path through the studios" });
    await waitFor(() => expect(within(path).getAllByRole("listitem")).toHaveLength(OTHER.length));
    expect(within(path).getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent)).toEqual(OTHER.map((s) => s.name));
  });
});

it("speaks the reader's language", async () => {
  mount(on("criteria"), { locale: "fr" });
  expect(await screen.findByText("Critères, essayés pour de vrai")).toBeDefined();
});
