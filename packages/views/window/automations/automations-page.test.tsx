// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@multica/core/api";
import type { SupportedLocale } from "@multica/core/i18n";
import { getTestResources } from "../../test/i18n";
import { FixtureWorkspace } from "../task-view/fixture-workspace";
import { automationApi, automationFixture, run, type AutomationFixtureOptions } from "./fixtures";
import { AutomationsPage, type AutomationsPageProps } from "./automations-page";

const toasts = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), toasts) }));
// The two forms of the other frame, which have their own tests.
vi.mock("../../autopilots/components/autopilot-dialog", () => ({
  AutopilotDialog: ({ mode, initial }: { mode: string; initial?: { title?: string } }) => (
    <div role="dialog" aria-label={`${mode} form`}>
      {initial?.title}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount(
  options: AutomationFixtureOptions = {},
  {
    overrides = {},
    locale = "en",
    ...props
  }: AutomationsPageProps & { overrides?: Record<string, (...args: never[]) => unknown>; locale?: SupportedLocale } = {},
) {
  const data = automationFixture(options);
  const calls: [string, unknown[]][] = [];
  const api = new Proxy(automationApi(data, overrides), {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof prop !== "string" || typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push([prop, args]);
        return value(...args);
      };
    },
  });
  render(
    <FixtureWorkspace api={api} locale={locale} resources={getTestResources(locale)}>
      <AutomationsPage {...props} />
    </FixtureWorkspace>,
  );
  const sent = (name: string) => calls.filter(([n]) => n === name).map(([, args]) => args);
  return { data, sent };
}

const list = () => screen.findByRole("list", { name: "Automations" });
const region = (name: string) => screen.findByRole("region", { name });

describe("the list", () => {
  it("says what the last run came to, and never that a failed one found nothing", async () => {
    const failed = run({ status: "failed", findings: null, headline: "Nothing found", failure_reason: "The machine went offline" });
    mount({
      automations: [{ title: "One" }, { title: "Two" }, { title: "Three" }, { title: "Four" }, { title: "Off", status: "paused" }],
      runs_of: {
        "auto-1": [run({ findings: { reported: 2, opened: 2, added: 0, over_cap: [], problem: "" } })],
        "auto-2": [run({})],
        "auto-3": [failed],
      },
    });
    const rows = within(await list());
    await waitFor(() => expect(rows.getByRole("button", { name: /One/ })).toHaveTextContent("2 tasks"));
    expect(rows.getByRole("button", { name: /Two/ })).toHaveTextContent(/Nothing$/);
    expect(rows.getByRole("button", { name: /Three/ })).toHaveTextContent("Failed");
    expect(rows.getByRole("button", { name: /Three/ })).not.toHaveTextContent("Nothing");
    expect(rows.getByRole("button", { name: /Four/ })).toHaveTextContent("Never run");
    expect(rows.getByRole("button", { name: /Off/ })).toHaveTextContent("Paused");
    expect(screen.getByText("4 on")).toBeInTheDocument();

    fireEvent.click(rows.getByRole("button", { name: /Three/ }));
    const runs = await region("Last runs");
    expect(await within(runs).findByText("Failed · The machine went offline")).toBeInTheDocument();
    expect(within(runs).queryByText("Nothing found")).toBeNull();
  });

  it("keeps the project's automations and those of no project, and moves with the arrows", async () => {
    mount({ automations: [{ title: "Mine" }, { title: "Nobody's", project_id: null }, { title: "Elsewhere", project_id: "p2" }] }, { projectId: "project-1" });
    const buttons = within(await list()).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    buttons[0]!.focus();
    fireEvent.keyDown(buttons[0]!, { key: "ArrowDown" });
    expect(buttons[1]).toHaveFocus();
  });

  it("offers to begin when there is none, and to try again when it did not load", async () => {
    mount({ automations: [] });
    expect(await screen.findByText(/No automation yet/)).toBeInTheDocument();
    cleanup();
    mount({}, { overrides: { listAutopilots: () => Promise.reject(new Error("down")) } });
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
  });
});

describe("what happens when it finds something", () => {
  it("saves each choice on its own", async () => {
    const { sent } = mount();
    const rules = await region("If it finds something");
    fireEvent.click(await within(rules).findByRole("switch", { name: /Complete the open task/ }));
    await waitFor(() => expect(sent("setFindingPolicy").at(-1)?.[2]).toEqual({ update_open: false }));
    const cap = within(rules).getByRole("textbox", { name: "3 tasks at most per run" });
    fireEvent.change(cap, { target: { value: "0" } });
    fireEvent.blur(cap);
    expect(sent("setFindingPolicy")).toHaveLength(1);
    await waitFor(() => expect(cap).toBeEnabled());
    fireEvent.change(cap, { target: { value: "7" } });
    fireEvent.blur(cap);
    await waitFor(() => expect(sent("setFindingPolicy").at(-1)?.[2]).toEqual({ cap: 7 }));
    expect(await within(rules).findByText("7 tasks at most per run")).toBeInTheDocument();
  });

  it("leaves an automation of before as it was until someone asks", async () => {
    const { sent } = mount({ automations: [{ execution_mode: "create_issue" }] });
    const rules = await region("If it finds something");
    const only = await within(rules).findByRole("switch", { name: /Open a task only/ });
    expect(only).not.toBeChecked();
    expect(within(rules).getAllByRole("switch")).toHaveLength(1);
    fireEvent.click(only);
    await waitFor(() => expect(sent("updateAutopilot")).toEqual([["auto-1", { execution_mode: "findings" }]]));
  });
});

const PERSON_LANES = [
  { key: "a", name: "Alpha", skip: ["check"] },
  { key: "b", name: "Beta" },
];
const TWO_STEPS = [
  { key: "make", name: "Make" },
  { key: "check", name: "Check" },
];
const studiosOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ key: `s${i}`, name: `Atelier ${i}`, icon: "box", color: "#000", steps: i ? [{ key: `x${i}`, name: `X${i}` }] : TWO_STEPS }));

describe("the road", () => {
  it.each([1, 2, 7])("is read from the workflow with %i studios", async (n) => {
    mount({ steps: TWO_STEPS, studios: studiosOf(n), lanes: PERSON_LANES, holders: { check: "person" }, policy: { lane_key: "b" } });
    const road = await region("The road of its tasks");
    const steps = within(await within(road).findByRole("list", { name: "Steps of the road" })).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual([expect.stringContaining("Make"), expect.stringContaining("Check")]);
    expect(steps[1]!.querySelector("[data-person]")).not.toBeNull();
    expect(within(road).getByText("You act only at: Check.")).toBeInTheDocument();
    fireEvent.click(within(road).getByRole("button", { name: /in Atelier 0/ }));
    // One line per studio, and the project's own start.
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(n + 1);
  });

  it("does not save a lane where nobody acts on a merge, until the project allows it", async () => {
    const { sent } = mount({ steps: TWO_STEPS, studios: studiosOf(1), lanes: PERSON_LANES, holders: { check: "person" }, policy: { lane_key: "b" } });
    const road = await region("The road of its tasks");
    fireEvent.click(await within(road).findByRole("button", { name: /Alpha/ }));
    expect(await within(road).findByRole("alert")).toHaveTextContent("No person acts on this lane");
    expect(sent("setFindingPolicy")).toHaveLength(0);
    fireEvent.click(within(road).getByRole("button", { name: "Keep the current road" }));
    expect(await within(road).findByText("You act only at: Check.")).toBeInTheDocument();

    fireEvent.click(within(road).getByRole("button", { name: /Alpha/ }));
    fireEvent.click(await within(road).findByRole("button", { name: "Allow in this project" }));
    await waitFor(() => expect(sent("setFindingPolicy").at(-1)?.[2]).toEqual({ studio_workflow_id: "wf-s0", lane_key: "a" }));
    expect(await within(road).findByText("No person acts on this road.")).toBeInTheDocument();
  });

  it("does not offer the permission to who may not give it", async () => {
    mount({ steps: TWO_STEPS, studios: studiosOf(1), lanes: PERSON_LANES, policy: { lane_key: "a" }, canAllow: false });
    const road = await region("The road of its tasks");
    expect(await within(road).findByRole("alert")).toBeInTheDocument();
    expect(within(road).queryByRole("button", { name: "Allow in this project" })).toBeNull();
  });

  it("says that the lane is gone", async () => {
    mount({ policy: { lane_key: "deleted" } });
    expect(await within(await region("The road of its tasks")).findByRole("alert")).toHaveTextContent("The lane chosen for its tasks no longer exists");
  });
});

describe("switching on", () => {
  it("says why the server refused", async () => {
    mount(
      { automations: [{ status: "paused" }] },
      {
        overrides: {
          updateAutopilot: () => {
            throw new ApiError("bad", 400, "Bad Request", { code: "automation_studio_gone" });
          },
        },
      },
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Watch 1 is on" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("studio chosen for its tasks no longer exists")));
    expect(screen.getByRole("switch", { name: "Watch 1 is on" })).not.toBeChecked();
  });

  it("keeps a prepared draft off until a person accepts it", async () => {
    const { sent } = mount({
      automations: [{ status: "paused", pause_reason: "draft", next_run_at: null }],
      runs_of: { "auto-1": [run({ draft: true, findings: null, headline: "Every Friday at 18:00" })] },
    });
    expect(await screen.findByText("Every Friday at 18:00", { selector: "[role=status] p" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run now" })).toBeDisabled();
    expect(sent("updateAutopilot")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Accept and switch on" }));
    await waitFor(() => expect(sent("updateAutopilot")).toEqual([["auto-1", { status: "active" }]]));
  });
});

it("shows a reader everything and lets them change nothing", async () => {
  mount({ automations: [{ can_write: false }] });
  const rules = await region("If it finds something");
  for (const control of await within(rules).findAllByRole("switch")) expect(control).toHaveAttribute("aria-disabled", "true");
  expect(screen.queryByRole("button", { name: "Run now" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
});

describe("the model of its own runs", () => {
  const chip = () => screen.findByRole("button", { name: /set by the automation|the agent’s setting/ });

  it("follows the agent until one is chosen, and goes back to it", async () => {
    const { sent, data } = mount();
    const button = await chip();
    expect(button).toHaveAccessibleName(/the agent’s setting/);
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Watch 1" });
    const models = await within(dialog).findAllByRole("button", { pressed: false });
    fireEvent.click(models[0]!);
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(sent("setAutomationModel")).toHaveLength(1));
    expect(sent("setAutomationModel")[0]).toEqual(["ws-fixture", "auto-1", expect.objectContaining({ provider: expect.any(String) })]);
    expect(data.state.model?.provider).toBeTruthy();
    await waitFor(async () => expect(await chip()).toHaveAccessibleName(/set by the automation/));
    fireEvent.click(await chip());
    fireEvent.click(await screen.findByRole("button", { name: "Back to the previous setting" }));
    await waitFor(() => expect(sent("setAutomationModel")[1]).toEqual(["ws-fixture", "auto-1", null]));
  });

  it.each([
    ["a reader", { automations: [{ can_write: false }] }],
    ["a server that keeps none", { model: undefined }],
    ["an automation that opens a task each time, which follows its workflow", { automations: [{ execution_mode: "create_issue" as const }] }],
  ])("is shown and not offered to %s", async (_who, options: AutomationFixtureOptions) => {
    mount(options);
    expect(await chip()).toBeDisabled();
  });
});

it("lists what a run left out", async () => {
  mount({
    runs_of: {
      "auto-1": [
        run({
          findings: { reported: 2, opened: 1, added: 0, problem: "", over_cap: [{ key: "k", title: "An old library", severity: "low" }] },
          tasks: [{ issue_id: "issue-1", identifier: "ABC-96", title: "A flaw", status: "prove", outcome: "opened", severity: "high" }],
        }),
      ],
    },
  });
  const runs = await region("Last runs");
  expect(await within(runs).findByRole("link", { name: "ABC-96, Prove" })).toHaveAttribute("href", "/synthetic/issues/ABC-96");
  fireEvent.click(within(runs).getByRole("button", { name: "1 more found" }));
  expect(within(runs).getByText("An old library")).toBeInTheDocument();
  expect(within(runs).getByText("Low")).toBeInTheDocument();
});

it("works with a server that knows nothing of findings", async () => {
  const older = { supported: false, items: [], runs: [], policy: {} };
  mount(
    { automations: [{ execution_mode: "create_issue", last_run_status: "completed" }] },
    { overrides: { listAutomationWatch: () => older, getAutomationWatch: () => older } },
  );
  expect(await screen.findByRole("status")).toHaveTextContent("This server is too old");
  expect(within(await list()).getByRole("button", { name: /Watch 1/ })).toHaveTextContent("Done");
  expect(screen.queryByRole("region", { name: "The road of its tasks" })).toBeNull();
  expect(screen.getByRole("button", { name: "Run now" })).toBeEnabled();
});

describe("a new automation", () => {
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: "New automation" }));

  it("is described in words, and the only agent prepares it", async () => {
    const createAutomationDraft = vi.fn(() => ({ id: "auto-9", started: true }));
    mount({ agentNames: ["Ada"] }, { projectId: "project-1", overrides: { createAutomationDraft } });
    await open();
    const words = await screen.findByRole("textbox", { name: "What the automation should do" });
    fireEvent.change(words, { target: { value: "  Watch the library " } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Prepare the automation" })).toBeEnabled());
    fireEvent.keyDown(words, { key: "Enter" });
    await waitFor(() =>
      expect(createAutomationDraft).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ words: "Watch the library", assignee_type: "agent", assignee_id: "agent-1", project_id: "project-1" }),
      ),
    );
  });

  it("guesses no agent among several", async () => {
    mount({ agentNames: ["Ada", "Blue"], automations: [{ created_by_id: "someone" }] });
    await open();
    fireEvent.change(await screen.findByRole("textbox", { name: "What the automation should do" }), { target: { value: "Watch" } });
    expect(screen.getByRole("button", { name: "Prepare the automation" })).toBeDisabled();
  });

  it("proposes the agent of the person's last automation", async () => {
    mount({
      agentNames: ["Ada", "Blue"],
      automations: [
        { assignee_id: "agent-1", created_at: "2026-12-01T09:00:00Z" },
        { assignee_id: "agent-2", created_at: "2026-12-02T09:00:00Z" },
      ],
    });
    await open();
    fireEvent.change(await screen.findByRole("textbox", { name: "What the automation should do" }), { target: { value: "Watch" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Prepare the automation" })).toBeEnabled());
    expect(screen.getByText(/Blue prepares the automation/)).toBeInTheDocument();
  });

  it("starts from a template in the form that exists", async () => {
    mount();
    await open();
    const templates = within(await screen.findByRole("list", { name: "Or start from a template" })).getAllByRole("button");
    fireEvent.click(templates[0]!);
    expect(await screen.findByRole("dialog", { name: "create form" })).not.toBeEmptyDOMElement();
  });
});

it("speaks the viewer's language", async () => {
  mount({ steps: TWO_STEPS, studios: studiosOf(2), lanes: PERSON_LANES, holders: { check: "person" }, policy: { lane_key: "b" } }, { locale: "fr" });
  const road = await region("Le chemin de ses tâches");
  expect(await within(road).findByText("Vous n’intervenez qu’à : Check.")).toBeInTheDocument();
});
