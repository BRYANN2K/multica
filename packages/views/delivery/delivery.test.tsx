// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { NO_ISSUE_VERSION, NO_LINKS, NO_VERSIONS, setDeliveryClient, VersionOpenError, type DeliveryClient } from "@multica/core/delivery/client";
import { usePassDraftStore } from "@multica/core/delivery/drafts";
import { deliveryKeys } from "@multica/core/delivery/queries";
import type { IssueLinks, ProjectVersion } from "@multica/core/delivery/types";
import { useModalStore } from "@multica/core/modals";
import type { FactoryWorkflow, Issue } from "@multica/core/types";
import { getTestResources } from "../test/i18n";
import { DOSSIER_READY, dossierOptions } from "../dossier/fixtures";
import { FixtureWorkspace } from "../window/task-view/fixture-workspace";
import { fixtureApi, fixtureData, WS, type FixtureOptions } from "../window/task-view/fixtures";
import { StudioMap } from "../factory/studio-map";
import { TaskCentre } from "../window/task-view/task-view";
import { StepActions } from "../window/studio-task";
import { useTaskWorkflow } from "../issues/components/task-flow";
import { DecisionCard } from "../task-chat/decision-card";
import { AskBackDialog } from "./ask-back-dialog";
import { arrival, fixtureClient, link, linkIssue, repository, ROADS, version, versions } from "./fixtures";
import { PassTaskDialog } from "./pass-task-dialog";
import type { DesignCanvasHost } from "../platform";
import { usePassing } from "./use-passing";
import { refWithRoads, RoadsDialog } from "./roads-dialog";
import { PrepareVersionButton, VersionFacts } from "./version/version-facts";
import { PrepareVersionDialog } from "./version/prepare-version-dialog";

const noop = () => {};
let qc: QueryClient;
function Grab({ children }: { children: ReactNode }) {
  qc = useQueryClient();
  return children;
}

function show(
  ui: ReactNode,
  client: Partial<DeliveryClient> = {},
  { api = {}, push = vi.fn(), canvas, ...options }: FixtureOptions & { canvas?: DesignCanvasHost; api?: Record<string, (...args: never[]) => unknown>; push?: (path: string) => void } = {},
) {
  setDeliveryClient(fixtureClient(client));
  const data = fixtureData(options);
  const fake = fixtureApi(data, api);
  render(
    <FixtureWorkspace
      api={fake}
      locale="en"
      resources={getTestResources("en")}
      designCanvasHost={canvas}
      navigation={{ push, replace: noop, back: noop, pathname: "/synthetic/issues", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p) => p }}
    >
      <Grab>{ui}</Grab>
    </FixtureWorkspace>,
  );
  return { data, push };
}

afterEach(cleanup);
beforeEach(() => {
  usePassDraftStore.setState({ drafts: {} });
  useModalStore.getState().close();
});

const links = (more: Partial<IssueLinks> = {}): IssueLinks => ({ ...NO_LINKS, supported: true, ...more });
const dialog = (Dialog: typeof PassTaskDialog, onOpenChange = noop) => <Dialog issueId="issue-1" open onOpenChange={onOpenChange} />;
const prepare = (onOpenChange = noop) => <PrepareVersionDialog projectId="project-1" open onOpenChange={onOpenChange} />;
const TEXT = { timeout: 15_000 };
vi.setConfig({ testTimeout: 30_000 });

function Ahead({ issue }: { issue: Issue }) {
  const { pending, canPass, goesOn } = usePassing(issue);
  return <output>{pending ? "reading" : `${canPass ? "can" : "cannot"} pass, ${goesOn ? "goes on" : "ends here"}`}</output>;
}

describe("passing a task on", () => {
  it.each([
    ["wf-st-c", "can pass, goes on"],
    ["wf-st-d", "can pass, ends here"],
    ["elsewhere", "can pass, goes on"],
  ])("knows whether a studio follows %s", async (workflow_id, said) => {
    show(<Ahead issue={{ ...fixtureData({}).issue, workflow_id } as unknown as Issue} />, { readLinks: async () => links() });
    expect(await screen.findByText(said, {}, TEXT)).toBeDefined();
  });

  it("shows what leaves, then passes it once however often it is clicked", async () => {
    let answer!: (value: never) => void;
    const passIssue = vi.fn(() => new Promise<never>((resolve) => (answer = resolve)));
    show(dialog(PassTaskDialog), { passIssue });
    fireEvent.click(await screen.findByRole("radio", { name: /Deliver/ }, TEXT));
    expect(await screen.findByText("The follow-up keeps the customer, the place and the device.")).toBeDefined();
    const unchecked = screen.getByLabelText<HTMLTextAreaElement>(/What was not checked/);
    expect(unchecked.value).toContain("AC-4");
    expect(unchecked.value).not.toContain("AC-1");
    const send = screen.getByRole("button", { name: "Pass on to Deliver" });
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(passIssue).toHaveBeenCalled());
    expect(passIssue).toHaveBeenCalledTimes(1);
    expect(passIssue.mock.calls[0]).toMatchObject(["issue-1", { workflow_id: "wf-st-d", contract: { criteria: [{ number: "AC-1", result: "pass" }, {}, { result: "fail" }, {}] } }]);
    answer({ created: true, issue: {}, link: link({ source: linkIssue(74), target: linkIssue(99, { title: "The linked one" }), to_studio: { workflow_id: "wf-st-d", name: "Deliver" } }) } as never);
    expect(await screen.findByText("The linked one")).toBeDefined();
    expect(screen.getByRole("button", { name: "Open the task" })).toBeDefined();
  });

  it("leads to the studio that follows, with the approved screens and what the others still lack", async () => {
    const url = "https://canvas.example.com/c/demo_1";
    const passIssue = vi.fn().mockRejectedValue(new Error("no"));
    const frame = (id: string, name: string, category: "approved" | "review") => ({
      id, canvasId: "demo_1", name, width: 10, height: 10, updatedAt: 1, approval: { status: "needs_review", statusId: category, category },
    });
    const canvas = {
      readCanvasFrames: async () => ({
        ok: true as const,
        overview: { id: "demo_1", name: "Katalog", role: "edit", frames: [frame("fr_1", "Eins", "approved"), frame("fr_2", "Zwei", "review")], frameStatuses: [] },
      }),
    } as unknown as DesignCanvasHost;
    show(dialog(PassTaskDialog), { passIssue }, { canvas, canvasUrl: url, pull: null, description: `${url}?frame=fr_1 ${url}?frame=fr_2`, contractFields: [{ key: "k9", name: "Leinwand", source: "screens" }, { key: "free", name: "Frei" }] });
    const send = await screen.findByRole("button", { name: "Pass on to Deliver" }, TEXT);
    await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>(/What was not checked/).value).toContain("Zwei: not approved"), TEXT);
    // The field the workflow fills from the canvas holds the approved screens alone.
    expect(screen.getByLabelText<HTMLTextAreaElement>(/Leinwand/).value).toBe("Eins");
    expect(screen.getByLabelText<HTMLTextAreaElement>(/Frei/).value).toBe("");
    expect(screen.getByRole("link", { name: "Eins" }).getAttribute("href")).toBe(`${url}?frame=fr_1`);
    expect(screen.queryByRole("link", { name: "Zwei" })).toBeNull();
    expect(screen.getByRole("note").textContent).toBe("Screens not approved yet: Zwei");
    fireEvent.click(send);
    await waitFor(() => expect(passIssue).toHaveBeenCalled());
    expect(passIssue.mock.calls[0]).toMatchObject(["issue-1", { workflow_id: "wf-st-d", contract: { links: [{ label: "Eins", url: `${url}?frame=fr_1` }], not_checked: expect.arrayContaining(["Zwei: not approved"]) } }]);
  });

  describe("on the last step of a studio that has one after it", () => {
    const steps = [
      { key: "a1", name: "Entwurf" },
      { key: "a2", name: "Abnahme", back: "a1", handler: { type: "member" as const, id: "me" } },
      { key: "a3", name: "Erledigt", category: "done" as const },
    ];
    const studios = [
      { key: "eins", name: "Werkstatt", icon: "hammer", color: "#3b82f6", steps },
      { key: "zwei", name: "Übergabe", icon: "truck", color: "#22c55e", steps: [{ key: "b1", name: "Los" }] },
    ];
    const options = { steps, status: "a2", studios, pull: null, description: "" } as FixtureOptions;
    const issueOf = () => ({ ...fixtureData(options).issue }) as unknown as Issue;
    const Card = ({ issue }: { issue: Issue }) => <DecisionCard issue={issue} workflow={useTaskWorkflow(issue)} been={["a1"]} />;

    it.each([
      ["the header", (issue: Issue) => <StepActions issue={issue} canvas={false} />],
      ["the chat's card", (issue: Issue) => <Card issue={issue} />, "Pass on to Übergabe?"],
    ])("names the next studio on the one main button of %s", async (_name, ui, question?: string) => {
      show(ui(issueOf()), {}, options);
      fireEvent.click(await screen.findByRole("button", { name: "Pass on to Übergabe" }, TEXT));
      expect(useModalStore.getState()).toMatchObject({ modal: "issue-pass", data: { issueId: "issue-1" } });
      expect(screen.queryByRole("button", { name: /Erledigt/ })).toBeNull();
      expect(screen.getByRole("button", { name: /Entwurf/ })).toBeDefined();
      if (question) expect(screen.getByText(question)).toBeDefined();
    });

    it.each([
      ["a1", "Move on to Abnahme?", 0],
      ["a2", "Pass on to Deliver?", 1],
    ])("offers to decide on a dossier from the chat's card at the last step alone (%s)", async (status, question, count) => {
      const text = "## Idee {#pitch}\n\nWas.";
      const held = { ...options, steps: [{ ...steps[0]!, handler: { type: "member" as const, id: "me" } }, ...steps.slice(1)], status, studios: undefined, description: text } as FixtureOptions;
      show(<Card issue={{ ...issueOf(), status, description: text } as Issue} />, {}, held);
      await screen.findByText(question, undefined, TEXT);
      await waitFor(() => expect(qc.isFetching()).toBe(0), TEXT);
      expect(screen.queryAllByRole("button", { name: /Deliver|Decide/ })).toHaveLength(count);
    });

    it("keeps the main action and the way back in the header, and the rest in one menu", async () => {
      const onNewTask = vi.fn();
      const came = { readLinks: async () => ({ ...NO_LINKS, supported: true, came_from: [link({ source: linkIssue(7), target: linkIssue(1) })] }) };
      show(<StepActions issue={issueOf()} onNewTask={onNewTask} />, came, options);
      await screen.findByRole("button", { name: "Pass on to Übergabe" }, TEXT);
      expect(screen.getAllByRole("button").map((button) => button.textContent || button.getAttribute("aria-label"))).toEqual(["More actions", "Send back to Entwurf", "Pass on to Übergabe"]);
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Stop", "Go back with a question...", "New task"]);
      fireEvent.click(screen.getByRole("menuitem", { name: "New task" }));
      expect(onNewTask).toHaveBeenCalledOnce();
      cleanup();
      // Where tasks are born the new one has its own button, and nothing is left for a menu.
      show(<StepActions issue={issueOf()} onNewTask={onNewTask} birthplace />, {}, { ...options, runs: false });
      await screen.findByRole("button", { name: "Pass on to Übergabe" }, TEXT);
      expect(screen.getByRole("button", { name: "New task" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    });

    it("sends on a task nobody holds, and only that one", async () => {
      const updateIssue = vi.fn(async (_id: string, patch: object) => ({ ...issueOf(), ...patch }));
      const steps = [{ key: "a0", name: "Anfang", handler: { type: "none", id: null } }, ...options.steps!];
      const held = { ...options, steps, status: "a0", runs: false, studios: [{ ...studios[0]!, steps }, studios[1]!] };
      const first = { ...issueOf(), status: "a0", assignee_type: null, assignee_id: null } as Issue;
      show(<StepActions issue={first} canvas={false} />, {}, { ...held, api: { updateIssue } });
      fireEvent.click(await screen.findByRole("button", { name: /Entwurf/ }, TEXT));
      await waitFor(() => expect(updateIssue).toHaveBeenCalledWith("issue-1", expect.objectContaining({ status: "a1" })));
      cleanup();
      show(<StepActions issue={{ ...first, assignee_type: "member", assignee_id: "someone" } as Issue} canvas={false} />, {}, held);
      await waitFor(() => expect(qc.isFetching()).toBe(0), TEXT);
      expect(screen.queryByRole("button", { name: /Entwurf/ })).toBeNull();
    });

    it("finishes the task without passing it on, from the dialog", async () => {
      const updateIssue = vi.fn(async (_id: string, patch: object) => ({ ...issueOf(), ...patch }));
      const passIssue = vi.fn();
      const onOpenChange = vi.fn();
      show(dialog(PassTaskDialog, onOpenChange), { passIssue }, { ...options, api: { updateIssue: updateIssue as never } });
      fireEvent.click(await screen.findByRole("button", { name: "Finish without passing on" }, TEXT));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(updateIssue).toHaveBeenCalledWith("issue-1", expect.objectContaining({ status: "a3" }));
      expect(passIssue).not.toHaveBeenCalled();
    });

    it("does not offer to finish over a pull request that is still open", async () => {
      show(dialog(PassTaskDialog), {}, { ...options, pull: undefined });
      await screen.findByRole("button", { name: "Pass on to Übergabe" }, TEXT);
      expect(screen.queryByRole("button", { name: "Finish without passing on" })).toBeNull();
    });
  });

  it("keeps the words when it fails, and when links change meanwhile", async () => {
    const passIssue = vi.fn().mockRejectedValue(new Error("the studio is gone"));
    show(dialog(PassTaskDialog), { passIssue });
    fireEvent.click(await screen.findByRole("radio", { name: /Deliver/ }, TEXT));
    fireEvent.change(await screen.findByLabelText(/What was decided/), { target: { value: "Only on paper" } });
    await qc.invalidateQueries({ queryKey: deliveryKeys.all(WS) });
    fireEvent.click(screen.getByRole("button", { name: "Pass on to Deliver" }));
    expect((await screen.findByRole("alert")).textContent).toContain("the studio is gone");
    expect(screen.getByLabelText<HTMLTextAreaElement>(/What was decided/).value).toBe("Only on paper");
    expect(passIssue.mock.calls[0]![1]).toMatchObject({ contract: { decided: ["Only on paper"] } });
  });

  it.each([
    ["an old server", { readLinks: async () => NO_LINKS }, {}, /does not pass tasks/],
    ["a guest", {}, { role: "guest" as const }, /Guests cannot/],
    ["a project without studios", {}, { pipeline: false }, /no other studio/],
  ])("says why not for %s", async (_, client, options, said) => {
    show(dialog(PassTaskDialog), client, options);
    expect(await screen.findByText(said, {}, TEXT)).toBeDefined();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("works with one other studio, under other names", async () => {
    const steps = [{ key: "a1", name: "Werkstatt" }];
    show(dialog(PassTaskDialog), {}, {
      steps,
      status: "a1",
      studios: [
        { key: "zwei", name: "Bau", icon: "hammer", color: "#3b82f6", steps },
        { key: "eins", name: "Übergabe", icon: "truck", color: "#22c55e", steps: [{ key: "b1", name: "Los" }] },
      ],
    });
    // The only one there is is chosen already.
    expect(await screen.findByRole("button", { name: "Pass on to Übergabe" }, TEXT)).toBeDefined();
  });

  it("asks a question back to the task it came from", async () => {
    const askBack = vi.fn().mockResolvedValue({ created: false, reopened: true, waiting: true, issue: {}, link: link({ kind: "question", target: linkIssue(40) }) });
    show(dialog(AskBackDialog), { askBack, readLinks: async () => links({ came_from: [link()] }) });
    fireEvent.change(await screen.findByLabelText("Your question", {}, TEXT), { target: { value: "Which shelf?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("It is open again.")).toBeDefined();
    expect(askBack).toHaveBeenCalledWith("issue-1", { question: "Which shelf?" });
  });
});

describe("preparing a version", () => {
  it("offers the advised road first and makes one version", async () => {
    let fail = true;
    const prepareVersion = vi.fn(async () => {
      if (fail) throw new Error("halfway");
      return { created: true, issue: { id: "v", identifier: "ABC-98" } as Issue, version: version() };
    });
    const { push } = show(prepare(), { prepareVersion, readVersions: async () => versions({ repositories: [repository(6, { roads: [ROADS[1]!, ROADS[2]!, ROADS[0]!] })] }) });
    const radios = await screen.findAllByRole("radio", {}, TEXT);
    expect(radios.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Trial, then online"),
      expect.stringContaining("Straight online"),
      expect.stringContaining("Trial only"),
    ]);
    expect(radios[0]!.textContent).toContain("trial (optional)");
    expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
    const go = screen.getByRole("button", { name: "Prepare" });
    fireEvent.click(go);
    fireEvent.click(go);
    expect((await screen.findByRole("alert")).textContent).toContain("halfway");
    expect(prepareVersion).toHaveBeenCalledTimes(1);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Prepare" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/synthetic/issues/ABC-98"));
    expect(prepareVersion).toHaveBeenLastCalledWith("project-1", { repository: "example/shop", road_key: "whole" });
  });

  it.each([1, 60])("lists %i tasks with what their data says is open", async (count) => {
    show(prepare(), { readVersions: async () => versions({ repositories: [repository(count)] }) }, {
      api: {
        getIssueCardFacts: () => ({
          supported: true,
          facts: [{ issue_id: "linked-1", verdicts: { total: 4, pass: 2, fail: 1 }, pull_requests: { checks_failed: 1, checks_running: 0 }, question: null, hold: null }],
        }),
        listIssues: () => ({ issues: [{ id: "linked-1", labels: [{ id: "l1", name: "Datenbank", color: "#f59e0b" }] }], total: 1 }),
      },
    });
    const list = await screen.findByRole("list", { name: "Tasks of the version" }, TEXT);
    expect(within(list).getAllByRole("listitem")).toHaveLength(count);
    expect(await within(list).findByText("2 criteria not met · Checks failed")).toBeDefined();
    expect(await within(list).findByText("Datenbank")).toBeDefined();
  });

  it("says that nothing waits, and leads to the roads", async () => {
    const close = vi.fn();
    show(prepare(close), { readVersions: async () => versions({ repositories: [repository(0)] }) });
    expect(await screen.findByText("Nothing was merged into work since the last version.", {}, TEXT)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Prepare" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set the roads" }));
    await waitFor(() => expect(useModalStore.getState().modal).toBe("project-roads"));
  });

  it.each([
    ["no road", { readVersions: async () => versions({ repositories: [repository(3, { roads: [] })] }) }, {}, /which branches a version goes through/],
    ["an old server", { readVersions: async () => NO_VERSIONS }, {}, /does not prepare versions/],
    ["a guest", {}, { role: "guest" as const }, /Guests cannot prepare/],
  ])("says so plainly with %s", async (_, client, options, said) => {
    show(prepare(), client, options);
    expect(await screen.findByText(said, {}, TEXT)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Prepare" })).toBeNull();
  });

  it("does not choose between roads nobody advised", async () => {
    show(prepare(), { readVersions: async () => versions({ repositories: [repository(2, { roads: [ROADS[1]!, ROADS[2]!] })] }) });
    expect((await screen.findByRole<HTMLButtonElement>("button", { name: "Choose a road" }, TEXT)).disabled).toBe(true);
  });

  it("leads to a version someone else opened meanwhile on another road", async () => {
    const open = version({ road: ROADS[1]! });
    show(prepare(), { prepareVersion: async () => Promise.reject(new VersionOpenError("a version is open", open)) });
    fireEvent.click(await screen.findByRole("button", { name: "Prepare" }, TEXT));
    expect(await screen.findByText(/already open on “Straight online”/)).toBeDefined();
    expect(screen.getByText("Version of January 2")).toBeDefined();
  });

  it.each([
    [true, "success", "ABC-98 prepares the version."],
    [false, "error", "The version was not prepared."],
  ] as const)("tells whoever closed the dialog meanwhile, and takes them nowhere (made: %s)", async (made, kind, said) => {
    const told = vi.spyOn(toast, kind).mockReturnValue("");
    let answer = () => {};
    const { push } = show(prepare(), {
      prepareVersion: () =>
        new Promise((resolve, reject) => {
          answer = () =>
            made ? resolve({ created: true, issue: { id: "v", identifier: "ABC-98" } as Issue, version: version() }) : reject(new Error("halfway"));
        }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Prepare" }, TEXT));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Prepare" }).disabled).toBe(true));
    cleanup();
    answer();
    await waitFor(() => expect(told).toHaveBeenCalledWith(said));
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps two repositories apart", async () => {
    const other = { ...repository(2, { roads: [ROADS[1]!] }), repository: "example/site", resource_id: "res-2" };
    const prepareVersion = vi.fn(() => new Promise<never>(noop));
    show(prepare(), { prepareVersion, readVersions: async () => versions({ repositories: [repository(0), other] }) });
    // The one with something to release comes up by itself.
    fireEvent.click(await screen.findByRole("button", { name: "Prepare" }, TEXT));
    await waitFor(() => expect(prepareVersion).toHaveBeenCalledWith("project-1", { repository: "example/site", road_key: "direct" }));
  });
});

describe("the map's facts", () => {
  const flow = (data: ReturnType<typeof fixtureData>, id: string) => data.workflows.find((w) => w.id === id) as unknown as FactoryWorkflow;
  const facts = (id: string, client: Partial<DeliveryClient> = {}, options: FixtureOptions = {}) => {
    const workflow = flow(fixtureData(options), id);
    show(
      <>
        <PrepareVersionButton projectId="project-1" workflowId={id} />
        <VersionFacts projectId="project-1" workflow={workflow} />
        <p>drawn</p>
      </>,
      client,
      options,
    );
  };

  it("draws the whole road where versions are made, with the door", async () => {
    facts("wf-st-d");
    const road = await screen.findByRole("list", { name: "Road of example/shop" }, TEXT);
    expect(within(road).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["work6 tasks", "trialif needed", "online6d ago"]);
    expect(screen.getByRole("button", { name: "Prepare a version" })).toBeDefined();
  });

  it("says only how far ahead it is where code is merged", async () => {
    facts("wf-st-c");
    expect(await screen.findByText("6 tasks merged since the last version", {}, TEXT)).toBeDefined();
    expect(screen.queryByText("online")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["in a studio that neither merges nor releases", "wf-st-a", {}],
    ["on an old server", "wf-st-d", { readVersions: async () => NO_VERSIONS }],
    ["when the project set nothing", "wf-st-c", { readVersions: async () => versions({ version_workflow_id: null, repositories: [repository(3, { roads: [] })] }) }],
  ])("is silent %s", async (_, id, client) => {
    facts(id, client);
    await waitFor(() => expect(qc.isFetching()).toBe(0));
    expect(screen.queryByTestId("version-facts")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the view of a version", () => {
  const RELEASE: FixtureOptions = { status: "ship", running: false, pull: null };
  const centre = <TaskCentre issueId="issue-1" lookedAt={null} onLook={noop} sheet={false} onSheetChange={noop} />;
  const read = (v: ProjectVersion | null) => ({ readIssueVersion: async () => ({ ...NO_ISSUE_VERSION, supported: true, version: v }) });
  const states = async () => within(await screen.findByRole("list", { name: "Road of example/shop" }, TEXT)).getAllByRole("listitem").map((li) => li.getAttribute("data-state"));

  it("says where it is, what it takes and the way back", async () => {
    show(centre, read(version()), RELEASE);
    expect(await states()).toEqual(["gathered", "arrived", "next"]);
    expect(screen.getByRole("region", { name: "In this version" }).textContent).toContain("Deposit on a quote");
    expect(await screen.findByText("Before it on online: ABC-61")).toBeDefined();
    expect(screen.getByText("On trial: undo #340")).toBeDefined();
  });

  it.each([
    ["an optional stop skipped", version({ arrivals: [arrival("online")], released_at: new Date().toISOString() }), ["gathered", "skipped", "arrived"]],
    ["a hotfix", version({ origin: "hotfix", tasks: [], road: ROADS[1]!, arrivals: [] }), ["gathered", "next"]],
    ["an arrival undone", version({ arrivals: [arrival("trial", { reverted_by_number: 341 })] }), ["gathered", "reverted", "ahead"]],
  ])("draws %s", async (_, v, expected) => {
    show(centre, read(v), RELEASE);
    expect(await states()).toEqual(expected);
  });

  it("sets apart what customers will read, and lists no criterion twice", async () => {
    const description = "## Criteria\n\n| AC | Criterion |\n| --- | --- |\n| AC-1 | The way back is ready. |\n\n## Für Kunden {#customers}\n\nA quote can ask for a deposit.";
    show(centre, read(version()), { ...RELEASE, description });
    expect((await screen.findByRole("region", { name: "What customers will read" }, TEXT)).textContent).toContain("A quote can ask for a deposit.");
    expect(screen.getAllByText(/The way back is ready/)).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Written in the task" })).toBeNull();
  });

  it("holds 60 tasks without showing them all at once", async () => {
    show(centre, read(version({ tasks: Array.from({ length: 60 }, (_, i) => ({ issue: linkIssue(i + 1), pull_requests: [] })) })), RELEASE);
    const list = await screen.findByRole("list", { name: "Tasks of the version" }, TEXT);
    expect(within(list).getAllByRole("listitem")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Show all (60)" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(60);
  });

  it("follows an arrival written by someone else", async () => {
    let now = version({ arrivals: [] });
    show(centre, { readIssueVersion: async () => ({ ...NO_ISSUE_VERSION, supported: true, version: now }) }, RELEASE);
    expect(await states()).toEqual(["gathered", "next", "ahead"]);
    now = version();
    await qc.invalidateQueries({ queryKey: deliveryKeys.issueVersions(WS) });
    await waitFor(async () => expect(await states()).toEqual(["gathered", "arrived", "next"]));
  });

  it("keeps the branch lines of a server without versions", async () => {
    show(centre, { readIssueVersion: async () => NO_ISSUE_VERSION, readVersions: async () => NO_VERSIONS }, RELEASE);
    expect(await screen.findByText(/read by the desktop app/, {}, TEXT)).toBeDefined();
  });
});

describe("the sheet's path", () => {
  const sheet = <TaskCentre issueId="issue-1" lookedAt={null} onLook={noop} sheet onSheetChange={noop} />;

  it("reads the real links both ways, with the contract and the doors", async () => {
    const from = linkIssue(40, { title: "The idea behind it", workflow_id: "wf-st-a" });
    const to = linkIssue(99, { title: "The parcel", workflow_id: "wf-st-d" });
    const readLinks = async () =>
      links({
        came_from: [link()],
        came_out: [link({ id: "link-2", source: linkIssue(74), target: to, contract: null, to_studio: { workflow_id: "wf-st-d", name: "Deliver" } })],
        path: [
          { ...from, relation: "before", kind: "passed" },
          { ...linkIssue(74, { id: "issue-1" }), relation: "self" },
          { ...to, relation: "after", kind: "passed" },
        ],
      });
    show(sheet, { readLinks });
    const path = await screen.findByRole("region", { name: "Path through the studios" }, TEXT);
    expect(await within(path).findByText("From ABC-40", {}, TEXT)).toBeDefined();
    expect(within(path).getByText("To ABC-99")).toBeDefined();
    expect(within(path).getByText("On a small screen")).toBeDefined();
    const contested = within(path).getByText("Pitch, Mara: Who is it for?");
    expect(contested.closest("details")).toBeNull();
    expect(contested.closest("[data-slot=contested]")?.textContent).toContain("Still contested");
    fireEvent.click(within(path).getByRole("button", { name: "Pass on to Deliver" }));
    expect(useModalStore.getState()).toMatchObject({ modal: "issue-pass", data: { issueId: "issue-1" } });
    fireEvent.click(within(path).getByRole("button", { name: "Go back with a question..." }));
    expect(useModalStore.getState().modal).toBe("issue-ask-back");
  });

  it("leaves the doors to the header and the chat where they are shown there", async () => {
    show(<TaskCentre issueId="issue-1" lookedAt={null} onLook={noop} sheet onSheetChange={noop} actionsElsewhere />, {
      readLinks: async () =>
        links({
          came_from: [link()],
          path: [
            { ...linkIssue(40, { workflow_id: "wf-st-a" }), relation: "before", kind: "passed" },
            { ...linkIssue(74, { id: "issue-1" }), relation: "self" },
          ],
        }),
    });
    const path = await screen.findByRole("region", { name: "Path through the studios" }, TEXT);
    expect(await within(path).findByText("From ABC-40", {}, TEXT)).toBeDefined();
    expect(within(path).queryByRole("button", { name: "Pass on..." })).toBeNull();
    expect(within(path).queryByRole("button", { name: "Go back with a question..." })).toBeNull();
  });

  it.each([
    ["an old server", { readLinks: async () => NO_LINKS }, {}],
    ["a guest", {}, { role: "guest" as const }],
  ])("offers nothing to %s", async (_, client, options) => {
    show(sheet, client, options);
    const path = await screen.findByRole("region", { name: "Path through the studios" }, TEXT);
    await waitFor(() => expect(qc.isFetching()).toBe(0));
    expect(within(path).queryByRole("button")).toBeNull();
  });
});

describe("the roads", () => {
  const roads = <RoadsDialog projectId="project-1" open onOpenChange={noop} />;
  const resource = (road = ROADS[1]!) => ({ id: "res-1", project_id: "project-1", workspace_id: WS, resource_type: "github_repo", resource_ref: { url: "https://github.com/example/shop", release_roads: [road] } });

  it("keeps what is typed while someone else saves, and offers theirs", async () => {
    let road = ROADS[1]!;
    show(roads, {}, { api: { listProjectResources: () => ({ resources: [resource(road)], total: 1 }) } });
    const first = await screen.findByLabelText<HTMLInputElement>("Road 1: Work gathers in", {}, TEXT);
    fireEvent.change(first, { target: { value: "mine" } });
    road = { ...road, name: "Renamed" };
    await qc.invalidateQueries();
    expect(await screen.findByText(/Someone changed these settings/)).toBeDefined();
    expect(first.value).toBe("mine");
    fireEvent.click(screen.getByRole("button", { name: "Take theirs" }));
    expect(screen.getByLabelText<HTMLInputElement>("Road 1: Name").value).toBe("Renamed");
  });

  it("says what people call arriving on a branch", async () => {
    const update = vi.fn(async (_p: string, _r: string, data: object) => ({ ...resource(), ...data }));
    show(roads, {}, { role: "owner", api: { listProjectResources: () => ({ resources: [resource()], total: 1 }), updateProjectResource: update as never } });
    const name = await screen.findByLabelText<HTMLInputElement>("Road 1: What arriving on online is called, such as prod", {}, TEXT);
    fireEvent.change(name, { target: { value: "prod" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![2]).toMatchObject({ resource_ref: { release_roads: [{ branches: [{ branch: "work" }, { branch: "online", name: "prod" }] }] } });
  });

  it("is read only for whoever does not manage the project", async () => {
    show(roads, {}, { role: "member", api: { listProjectResources: () => ({ resources: [resource()], total: 1 }) } });
    expect(await screen.findByText(/Only those who manage/, {}, TEXT)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("drops the release branch only when no road ends there", () => {
    const ref = { url: "u", ref: "x", release_branch: "online" };
    expect(refWithRoads(ref, [ROADS[1]!])).toEqual({ url: "u", ref: "x", release_branch: "online", release_roads: [ROADS[1]] });
    expect(refWithRoads(ref, [ROADS[2]!])).toEqual({ url: "u", ref: "x", release_roads: [ROADS[2]] });
  });
});

describe("what was still contested when the task arrived", () => {
  const centre = <TaskCentre issueId="issue-1" lookedAt={null} onLook={noop} sheet={false} onSheetChange={noop} />;
  const contested = [{ section: "Pitch", by: "Robin", text: "too wide" }];
  const handed = link();

  it("stands over the work, with the section and who said it", async () => {
    show(centre, { readLinks: async () => links({ came_from: [link({ contract: { ...handed.contract!, contested } })] }) });
    expect((await screen.findByText("Pitch, Robin: too wide", {}, TEXT)).closest('[role="status"]')).not.toBeNull();
  });

  it("leaves it to the dossier's own sections, which also say once it is settled", async () => {
    show(centre, { readLinks: async () => links({ came_from: [link({ contract: { ...handed.contract!, contested } })] }) }, dossierOptions(DOSSIER_READY));
    await waitFor(() => expect(document.querySelector('[data-view="dossier"] h2')).not.toBeNull(), TEXT);
    await waitFor(() => expect(qc.isFetching()).toBe(0), TEXT);
    expect(screen.queryByText("Pitch, Robin: too wide")).toBeNull();
  });

  it("says nothing when nothing was", async () => {
    show(centre, { readLinks: async () => links({ came_from: [link({ contract: { ...handed.contract!, contested: [] } })] }) });
    await waitFor(() => expect(document.querySelector("[data-view]")).not.toBeNull(), TEXT);
    expect(screen.queryByText("Still contested")).toBeNull();
  });
});

describe("the map of a studio", () => {
  const audit = { key: "look", name: "Look it over", icon: "scan", fields: [], sections: [], audit: { areas: [] } };
  const first = { key: "first", name: "First", fields: [], sections: [] };
  const open = (points: object[], options: FixtureOptions = {}, more: Partial<DeliveryClient> = {}) => {
    const on = { onStart: vi.fn(), onEdit: vi.fn(), onTask: vi.fn() };
    show(<StudioMap projectId="project-1" workflowId="wf-st-c" lead={<b>lead</b>} {...on} />, more, {
      startingPoints: points as never,
      ...options,
      api: { getFactoryLive: async () => ({ steps: [], generated_at: "", lost: 0, supported: true }) },
    });
    return on;
  };

  it("offers what the studio does, and nothing of the factory page", async () => {
    const { onStart, onEdit } = open([first, audit]);
    expect(await screen.findByRole("heading", { level: 1, name: "Assemble flow" }, TEXT)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Look it over" }));
    expect(onStart).toHaveBeenLastCalledWith("wf-st-c", "look");
    fireEvent.click(await screen.findByRole("button", { name: "New task" }));
    expect(onStart).toHaveBeenLastCalledWith("wf-st-c");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Measures|Board|List|Filter|Display/ })).toBeNull();
  });

  it("still begins a task where no studio says how, in the window for any task", async () => {
    const { onStart } = open([]);
    fireEvent.click(await screen.findByRole("button", { name: "New task" }, TEXT));
    expect(onStart).not.toHaveBeenCalled();
    expect(useModalStore.getState()).toMatchObject({ modal: expect.stringContaining("create"), data: { project_id: "project-1", workflow_id: "wf-st-c" } });
  });

  it("prepares a version where versions are made, and begins no other task there", async () => {
    open([first], {}, { readVersions: async () => versions({ version_workflow_id: "wf-st-c" }) });
    expect(await screen.findByRole("button", { name: /Prepare a version/ }, TEXT)).toBeDefined();
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
  });

  it("offers a guest the map alone", async () => {
    open([first, audit], { role: "guest" });
    expect(await screen.findByRole("heading", { level: 1 }, TEXT)).toBeDefined();
    expect(screen.queryByRole("button", { name: /Look it over|New task|Edit/ })).toBeNull();
  });
});
