// @vitest-environment jsdom
/** The Models table, the one dialog and a task's chip, on workspaces that name things their own way. */

import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { AgentTask, FactoryWorkflow, ModelSetting } from "@multica/core/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskModelChip } from "./chip";
import { modelFixture, setting, type ModelFixtureOptions } from "./fixtures";
import { ModelWorkspace } from "./harness";
import { RunModelLine } from "./run-line";
import { StartModelChip } from "./start-chip";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("../factory/factory-map", () => ({
  FactoryMap: ({ models }: { models?: { of: (s: string, l: string) => { provider: string } | null; open: (s: string, l: string) => void } }) => (
    <button type="button" data-testid="map" data-provider={models?.of("assemble", "")?.provider} onClick={() => models?.open("assemble", "")} />
  ),
}));

// Checking every ancestor of every cell for visibility is most of the time here.
configure({ defaultHidden: true });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (provider: string, model: string, thinking_level = "") => ({ provider, model, thinking_level });

function open(options: ModelFixtureOptions = {}, view: { query?: string; chip?: boolean; person?: boolean } = {}) {
  const fixture = modelFixture(options);
  if (view.person) Object.assign(fixture.data.issue, { assignee_type: "member", assignee_id: "user-1" });
  render(
    <ModelWorkspace fixture={fixture} locale="en" query={view.query ?? "show=models"}>
      {view.chip ? <TaskModelChip issueId="issue-1" writesTo={{ type: "agent", id: "agent-1" }} /> : undefined}
    </ModelWorkspace>,
  );
  return { ...fixture, user: { click: async (element: Element) => void fireEvent.click(element) } };
}

const cells = (stepKey: string) =>
  [...document.querySelectorAll(`[data-step-row="${stepKey}"] td`)].map((td) => ({
    text: td.textContent ?? "",
    own: !!td.querySelector("[data-own]"),
  }));
const chosen = () => within(screen.getByRole("dialog")).getAllByRole("button", { pressed: true }).map((b) => b.textContent);

describe("the Models table", () => {
  it("tells what is set on a lane from what is followed, and the steps a lane skips", async () => {
    open();
    await waitFor(() => expect(cells("assemble")[0]!.text).toContain("Cobalt 2"));
    const build = cells("assemble");
    expect(build).toHaveLength(6);
    expect(build.map((c) => c.own)).toEqual([false, true, false, true, true, false]);
    expect(build[1]!.text).toBe("Atlas SMoyen+2");
    expect(build[5]!.text).toBe("Skipped");
    // Set for the step: its own there, followed on every lane that has none.
    expect(cells("spin").map((c) => c.own)).toEqual([true, false, false, false, false, false]);
    expect(cells("spin")[2]!.text).toContain("Atlas S");
    // A person's step runs no model.
    expect(document.querySelector('[data-step-row="agree"]')).toBeNull();
  });

  it("names the lanes where the check has the code's model, and whether a backup differs", async () => {
    open();
    await waitFor(() => expect(document.querySelectorAll('[data-slot="model-clash"]')).toHaveLength(3));
    const clashes = [...document.querySelectorAll('[data-slot="model-clash"]')].map((c) => c.textContent);
    expect(clashes[0]).toContain("Rapide: Premier tour");
    expect(clashes[0]).toContain("The first different backup");
    expect(clashes[1]).toContain("Délicate: Recette, Serrurerie");
    expect(clashes[1]).toContain("Add one");
  });

  it.each([
    { lanes: [] as string[], steps: 1 },
    { lanes: ["唯一"], steps: 2 },
    { lanes: ["а", "б", "в", "г", "д", "е", "ж"], steps: 7 },
  ])("fits $steps steps and $lanes.length lanes of any name", async ({ lanes, steps }) => {
    open({
      lanes,
      zones: [],
      agents: ["蓮"],
      steps: Array.from({ length: steps }, (_, i) => ({ key: `k${steps - i}`, name: `工程 ${i}`, agent: 0 })),
    });
    await waitFor(() => expect(document.querySelectorAll("[data-step-row]")).toHaveLength(steps));
    expect(cells("k1")).toHaveLength(lanes.length + 1);
    expect(screen.getAllByText("蓮")).toHaveLength(steps);
    for (const lane of lanes) expect(screen.getByRole("columnheader", { name: lane })).toBeTruthy();
  });

  it("changes one lane of one step and leaves every other field out of the write", async () => {
    const { user, writes } = open();
    await waitFor(() => expect(cells("accept")[2]!.text).toContain("Atlas L"));
    await user.click(screen.getByRole("button", { name: /^Recette, Courante/ }));
    await user.click(await screen.findByRole("button", { name: /Ember/ }));
    // Ember reports no effort: none is offered and none is sent.
    expect(screen.getByText("Ember has no effort level.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(writes.workflow).toHaveLength(1));
    const sent = writes.workflow[0] as { steps: Record<string, unknown>[]; base_version: string };
    expect(sent.base_version).toBe("1");
    const step = sent.steps.find((s) => s.status_key === "accept")!;
    expect(step.lane_models).toEqual({
      "lane-2": { ...row("vibe", "ember"), fallbacks: [row("codex", "cobalt", "high")], on_exhausted: "wait" },
    });
    expect(step).not.toHaveProperty("model_setting");
    // Left out keeps them: the others say nothing of their models.
    for (const other of sent.steps.filter((s) => s !== step)) expect(other).not.toHaveProperty("lane_models");
    await waitFor(() => expect(cells("accept")[2]!.own).toBe(true));
  });

  it("goes back to what the step says", async () => {
    const { user, writes } = open();
    await waitFor(() => expect(cells("plan")[1]!.own).toBe(true));
    await user.click(screen.getByRole("button", { name: /^Cadrage, Rapide/ }));
    await user.click(await screen.findByRole("button", { name: "Back to the previous setting" }));
    await waitFor(() => expect(writes.workflow).toHaveLength(1));
    const step = (writes.workflow[0] as { steps: Record<string, unknown>[] }).steps.find((s) => s.status_key === "plan")!;
    expect(Object.keys(step.lane_models as object)).toEqual(["lane-3"]);
  });

  it("shows it to someone who may not edit the workflow, without letting them save", async () => {
    const { user } = open({ role: "member" });
    await waitFor(() => expect(cells("plan")[1]!.own).toBe(true));
    expect(screen.getByRole("switch").getAttribute("aria-disabled") ?? screen.getByRole("switch").hasAttribute("disabled")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Cadrage, Rapide/ }));
    expect(await screen.findByText(/Only the workflow/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Apply" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Back to the previous setting" })).toBeNull();
  });
});

describe("the map", () => {
  it("switches between its steps and their models, and marks each step with its tool", async () => {
    const { user } = open({}, { query: "" });
    const map = await screen.findByTestId("map");
    await waitFor(() => expect(map.dataset.provider).toBe("codex"));
    await user.click(map);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Assemblage" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Models" }));
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.queryByTestId("map")).toBeNull();
  });
});

describe("the chip under a task's message box", () => {
  const chip = () => screen.findByRole("button", { name: /^Cobalt 2, / });

  it("chooses for this task only", async () => {
    const { user, writes } = open({}, { chip: true });
    expect((await chip()).textContent).toBe("Cobalt 2Élevé70%");
    await user.click(await chip());
    expect(chosen()).toEqual(expect.arrayContaining(["This task only", "Cobalt 270% left", "Élevé", "Wait for the plan"]));
    await user.click(screen.getByRole("button", { name: /Atlas L/ }));
    await user.click(screen.getByRole("button", { name: "Max" }));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(writes.task).toHaveLength(1));
    expect(writes.task[0]).toMatchObject({ statusKey: "assemble", setting: row("claude", "atlas-large", "max") });
    expect(writes.workflow).toHaveLength(0);
    expect(await screen.findByRole("button", { name: "Atlas L, chosen for this task" })).toBeTruthy();
  });

  it("shows the model of who reads the message while a person has the task, for this task only", async () => {
    const { user, writes } = open({}, { chip: true, person: true });
    await user.click(await screen.findByRole("button", { name: /^Atlas L, the agent/ }));
    expect(screen.queryByRole("button", { name: "All Courante tasks" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Delta/ }));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(writes.task).toHaveLength(1));
    expect(writes.workflow).toHaveLength(0);
  });

  it("chooses for every task of its lane", async () => {
    const { user, writes } = open({}, { chip: true });
    await user.click(await chip());
    await user.click(screen.getByRole("button", { name: "All Courante tasks" }));
    await user.click(screen.getByRole("button", { name: /Delta/ }));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(writes.workflow).toHaveLength(1));
    expect(writes.task).toHaveLength(0);
    const step = (writes.workflow[0] as { steps: { status_key: string; lane_models?: Record<string, ModelSetting> }[] }).steps.find(
      (s) => s.status_key === "assemble",
    )!;
    expect(Object.keys(step.lane_models!).sort()).toEqual(["lane-1", "lane-2", "lane-3", "lane-4"]);
    expect(step.lane_models!["lane-2"]!.provider).toBe("antigravity");
  });

  it("orders, adds and removes backups", async () => {
    const { user, writes } = open({}, { chip: true });
    await user.click(await chip());
    await user.click(screen.getByRole("button", { name: "Move up" }));
    await user.click(screen.getAllByRole("button", { name: "Remove" })[1]!);
    await user.click(screen.getByRole("button", { name: "Add a backup" }));
    await user.click(screen.getByRole("button", { name: "Delta" }));
    await user.click(screen.getByRole("button", { name: "Ask me" }));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(writes.task).toHaveLength(1));
    expect(writes.task[0]).toMatchObject({
      setting: { fallbacks: [row("vibe", "ember"), row("antigravity", "delta", "high")], on_exhausted: "ask" },
    });
  });

  it("says which backup the agent's machine lacks", async () => {
    const { user } = open(
      { tools: ["claude", "codex"], task: setting(row("codex", "cobalt", "high"), [row("vibe", "ember"), row("claude", "atlas-small")]) },
      { chip: true },
    );
    await user.click(await chip());
    const backups = [...document.querySelectorAll('[data-slot="model-backup"]')].map((b) => b.textContent);
    expect(backups[0]).toContain("Not installed on Bench");
    expect(backups[1]).toContain("48%");
  });
});

describe("the chip of a task not made yet", () => {
  it("shows what the step says, hands over the choice, and goes back to the step", async () => {
    const fixture = modelFixture({});
    const workflow = { ...fixture.data.workflows[0]! } as unknown as FactoryWorkflow;
    workflow.steps = workflow.steps.map((s) => (s.status_key === "assemble" ? { ...s, name: "First draft" } : s));
    const worker = { type: "agent", id: workflow.steps.find((s) => s.status_key === "assemble")!.handler.id! };
    const onChange = vi.fn();
    function Box() {
      const [value, setValue] = useState<ModelSetting>();
      return (
        <StartModelChip
          workflow={workflow}
          stepKey="assemble"
          who={worker}
          value={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
      );
    }
    render(<ModelWorkspace fixture={fixture} locale="en"><Box /></ModelWorkspace>);
    fireEvent.click(await screen.findByRole("button", { name: /^Cobalt 2, / }));
    expect(within(screen.getByRole("dialog")).getByRole("heading", { name: /First draft/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Atlas L/ }));
    fireEvent.click(screen.getByRole("button", { name: "Max" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining(row("claude", "atlas-large", "max")));
    fireEvent.click(await screen.findByRole("button", { name: "Atlas L, chosen for this task" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to the step’s setting" }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(fixture.writes.task).toHaveLength(0);
  });
});

describe("a run", () => {
  const line = (task: Partial<AgentTask>) => {
    const fixture = modelFixture();
    render(
      <ModelWorkspace fixture={fixture} locale="en">
        <RunModelLine task={task as AgentTask} />
      </ModelWorkspace>,
    );
    return document.querySelector('[data-slot="run-model"]')?.textContent ?? null;
  };

  it("names the model that worked and why it changed", () => {
    expect(
      line({
        status: "completed",
        run_model: {
          ran: row("codex", "cobalt"),
          switches: [{ provider: "claude", model: "atlas-large", reason: "agent_error.provider_quota_limit" }],
        },
      }),
    ).toBe("cobaltatlas-large: no quota left");
  });

  it("says when its machine is too old, and when no other model could check", () => {
    expect(line({ status: "completed", run_model: { ran: row("claude", "a"), ignored: "old_daemon" } })).toContain("too old");
    cleanup();
    expect(line({ status: "completed", run_model: { ran: row("claude", "a"), check: "same" } })).toContain("Same model as the code");
  });

  it("says until when it waits, and nothing for a run nothing was chosen for", () => {
    expect(line({ status: "queued", run_model: { wait_until: "2027-03-04T05:06:00Z" } })).toMatch(/^Waits for the plan until /);
    cleanup();
    expect(line({ status: "queued" })).toBeNull();
  });
});
