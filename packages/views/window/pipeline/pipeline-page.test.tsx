// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useActiveIssueViewStore } from "@multica/core/issue-views/active-view-store";
import { issueKeys } from "@multica/core/issues/queries";
import { getIssueSurfaceViewStore } from "@multica/core/issues/stores/surface-view-store";
import { useModalStore } from "@multica/core/modals";
import { usePipelineViewStore } from "@multica/core/projects/pipeline-view-store";
import { PAGES_WS, spread, STUDIOS, type StudioSpec } from "../pages-fixture";
import { layOut, mountPage } from "../../test/window-pages";
import { PipelinePage } from "./pipeline-page";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(layOut);
afterEach(() => {
  cleanup();
  usePipelineViewStore.setState({ layouts: {}, searches: {} });
  useActiveIssueViewStore.setState({ active: {} });
  const store = getIssueSurfaceViewStore("project:project-1");
  store.getState().clearFilters();
  store.getState().setViewMode("board");
});

const mount = (options: Parameters<typeof mountPage>[1] = {}) => mountPage(<PipelinePage projectId="project-1" />, options);
const LONG = { timeout: 20_000 };
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-row-key]")];
const keys = () => rows().map((row) => row.dataset.rowKey!.replace("issue-", ""));
const row = (identifier: string) => screen.getByRole("link", { name: new RegExp(`^${identifier} `) });
const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const ready = () => waitFor(() => expect(rows().length).toBeGreaterThan(0), LONG);

const studio = (i: number): StudioSpec => ({
  key: `salle-${i}`,
  name: `Salle numéro ${i}`,
  icon: "layers",
  color: "#f97316",
  steps: [
    ["Début", "map"],
    ["Fin", "check"],
  ],
});

describe("tracks", () => {
  it("draws one line per open task, the most advanced first, with each studio's count", async () => {
    mount();
    await ready();
    expect(keys()).toEqual("61 98 70 72 96 68 71 75 77 92 73 74 86 83 91 79 88 90".split(" "));
    expect(headings()).toEqual(["Esquisse2", "Maquette3", "Forge11", "Envoi2"]);
    expect(screen.getByText("18 tasks")).toBeTruthy();
  });

  it.each([1, 2, 7])("fits %i studios", async (count) => {
    const studios = Array.from({ length: count }, (_, i) => studio(count - i));
    mount({ studios, tasks: spread(count * 2, studios) });
    await ready();
    expect(headings()).toEqual(studios.map((s) => `${s.name}2`));
    // One mark per step of each studio, on every line; a studio nothing is known of draws its own in one.
    const marks = [...rows()[0]!.querySelectorAll<HTMLElement>("[data-state]")];
    expect(marks.reduce((sum, mark) => sum + Number(mark.dataset.steps ?? 1), 0)).toBe(count * 2);
  });

  it("shows the one workflow of a project without a pipeline", async () => {
    mount({ pipeline: false, studios: [studio(1)], tasks: spread(3, [studio(1)]) });
    await ready();
    expect(headings()).toEqual(["Salle numéro 1 (flux)3"]);
    expect(rows()).toHaveLength(3);
  });

  it("marks the step, the lane's skips and what the links say of the studios passed", async () => {
    mount();
    await ready();
    const audit = row("ESS-92");
    expect(within(audit).getByText("Blindage")).toBeTruthy();
    // Four of the twelve steps it is in, and two of the studio to come.
    expect(audit.querySelectorAll('[data-state="skipped"]')).toHaveLength(6);
    // A finished parent, read by id, says which studio was passed.
    await waitFor(() => expect(within(row("ESS-72")).getByTitle("Maquette: from ESS-41")).toBeTruthy(), LONG);
    const continued = row("ESS-72");
    expect(continued.querySelectorAll('[title="Maquette: from ESS-41"] [data-state="passed"]')).toHaveLength(7);
    // Nothing links it to the first studio: nothing is said to be passed there.
    const first = within(continued).getByTitle("Esquisse: no linked task");
    const unknown = [...first.querySelectorAll<HTMLElement>('[data-state="unknown"]')];
    expect(unknown.map((marks) => marks.dataset.steps)).toEqual(["6"]);
    expect(first.querySelector('[data-state="passed"]')).toBeNull();
  });

  it("follows the task a task was continued from", async () => {
    mount({
      overrides: {
        getIssueCardFacts: (_: string, ids: string[]) => ({
          supported: true,
          facts: ids.map((id) => ({ issue_id: id, source_issue_id: id === "issue-96" ? "issue-42" : null, run: null, hold: null })),
        }),
      },
    });
    await ready();
    await waitFor(() => expect(within(row("ESS-96")).getByTitle("Maquette: from ESS-42")).toBeTruthy(), LONG);
  });

  it("shows who holds the current step, or that it waits for a person", async () => {
    mount();
    await ready();
    const chip = (id: string) => row(id).querySelector('[data-slot="track-chip"]')!;
    expect(chip("ESS-77").getAttribute("data-state")).toBe("current");
    expect(chip("ESS-77").querySelector('[data-slot="avatar"]')).toBeTruthy();
    expect(chip("ESS-98").getAttribute("data-state")).toBe("waiting");
    expect(chip("ESS-98").querySelector('[data-slot="avatar"]')).toBeNull();
    expect(row("ESS-98").getAttribute("aria-label")).toContain("Envoi");
  });

  it("opens the task on a click, and with J, K and Enter", async () => {
    const { push } = mount();
    await ready();
    fireEvent.click(row("ESS-72"));
    expect(push).toHaveBeenLastCalledWith("/synthetic/issues/ESS-72");
    push.mockClear();
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => void fireEvent.keyDown(document.body, { key: "j" }));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-row-key")).toBe("issue-61"));
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "j" }));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-row-key")).toBe("issue-98"));
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" }));
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "k" }));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-row-key")).toBe("issue-98"));
    // The focused line is a link: Enter is its own click.
    fireEvent.click(document.activeElement!);
    expect(push).toHaveBeenLastCalledWith("/synthetic/issues/ESS-98");
    (document.activeElement as HTMLElement).blur();
    act(() => void fireEvent.keyDown(document.body, { key: "Enter" }));
    expect(push).toHaveBeenLastCalledWith("/synthetic/issues/ESS-98");
  });

  it("slides a task that moved, on the same line", async () => {
    const { state, client, data } = mount();
    await ready();
    const line = row("ESS-86").closest("li")!;
    // It reaches the last step of the last studio.
    state.issues = state.issues.map((issue) =>
      issue.number === 86 ? { ...issue, status: `${data.studios[3]!.key}-5`, workflow_id: `wf-${data.studios[3]!.key}` } : issue,
    );
    await act(() => client().invalidateQueries({ queryKey: issueKeys.tableAll(PAGES_WS) }));
    await waitFor(() => expect(keys()[0]).toBe("86"), LONG);
    expect(row("ESS-86").closest("li")).toBe(line);
    expect(headings()).toEqual(["Esquisse2", "Maquette3", "Forge10", "Envoi3"]);
  });

  it("stays fluid with 2,000 tasks: only the lines in view are drawn and asked about", async () => {
    const asked: number[] = [];
    mount({
      tasks: spread(2000),
      overrides: {
        getIssueCardFacts: (_: string, ids: string[]) => {
          asked.push(ids.length);
          return { supported: true, facts: [] };
        },
      },
    });
    await ready();
    await waitFor(() => expect(screen.getByText("2000 tasks")).toBeTruthy(), LONG);
    expect(rows().length).toBeLessThan(40);
    expect(Math.max(...asked)).toBeLessThan(40);
  });
});

describe("columns", () => {
  it("lists the same tasks under their studio, and keeps the choice", async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Forge" })).toBeTruthy(), LONG);
    const forge = screen.getByRole("region", { name: "Forge" });
    expect(within(forge).getAllByRole("link")[0]!.textContent).toContain("ESS-70");
    expect(within(screen.getByRole("region", { name: "Envoi" })).getAllByRole("link")).toHaveLength(2);
    expect(usePipelineViewStore.getState().layouts["project-1"]).toBe("columns");
    act(() => void fireEvent.keyDown(document.body, { key: "j" }));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-row-key")).toBe("issue-88"));
  });

  it("leaves the plain list one click away", async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    await waitFor(() => expect(getIssueSurfaceViewStore("project:project-1").getState().viewMode).toBe("list"), LONG);
    await waitFor(() => expect(document.querySelector('[data-slot="pipeline-tracks"]')).toBeNull());
  });
});

describe("filters, search and saved views", () => {
  it("narrow the tracks and the columns alike", async () => {
    mount();
    await ready();
    act(() => getIssueSurfaceViewStore("project:project-1").getState().toggleStatusFilter(`${STUDIOS[2]!.key}-9`));
    await waitFor(() => expect(keys()).toEqual(["72", "96"]), LONG);
    expect(screen.getByText("2 of 18 tasks")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Forge" })).getAllByRole("link")).toHaveLength(2), LONG);
    expect(within(screen.getByRole("region", { name: "Envoi" })).queryByRole("link")).toBeNull();
  });

  it("search on the server, and say when nothing matches", async () => {
    mount();
    await ready();
    const box = screen.getByRole("searchbox");
    fireEvent.change(box, { target: { value: "planning" } });
    await waitFor(() => expect(keys()).toEqual(["70", "68"]), LONG);
    fireEvent.change(box, { target: { value: "introuvable" } });
    await waitFor(() => expect(screen.getByText("No task matches")).toBeTruthy(), LONG);
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    await waitFor(() => expect(keys()).toHaveLength(18), LONG);
  });

  it("apply an open saved view", async () => {
    const saved = {
      id: "view-1",
      workspace_id: PAGES_WS,
      name: "Mes refontes",
      scope_type: "project",
      scope_id: "project-1",
      scope_variant: null,
      visibility: "private",
      creator_id: "me",
      position: 0,
      revision: 1,
      query: { statusFilters: [`${STUDIOS[1]!.key}-6`] },
      display: { viewMode: "board" },
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };
    useActiveIssueViewStore.getState().setActive(`${PAGES_WS}:project:project-1`, "view-1");
    mount({ overrides: { listIssueViews: () => [saved] } });
    await waitFor(() => expect(keys()).toEqual(["83"]), LONG);
    expect(screen.getByText("Mes refontes")).toBeTruthy();
  });
});

describe("states and rights", () => {
  it("shows a loading state, then says when the project has no open task", async () => {
    mount({ tasks: [] });
    expect(screen.getByTestId("pipeline-loading")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("No open task")).toBeTruthy(), LONG);
    // The header's button and the empty page's.
    expect(screen.getAllByRole("button", { name: "New task" })).toHaveLength(2);
  });

  it("says when the tasks could not be read, and reads them again", async () => {
    let down = true;
    const { data } = mount({
      overrides: {
        listIssues: () => {
          if (down) throw new Error("offline");
          return { issues: data.issues, total: data.issues.length };
        },
      },
    });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("could not be loaded"), LONG);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await ready();
  });

  it("gives a guest the tracks without a new task or the chain's editor", async () => {
    mount({ role: "guest" });
    await ready();
    await waitFor(() => expect(screen.queryByRole("button", { name: "New task" })).toBeNull(), LONG);
    expect(screen.queryByRole("button", { name: "Edit the chain" })).toBeNull();
  });

  it("creates a task in the first studio", async () => {
    mount();
    await ready();
    fireEvent.click(await screen.findByRole("button", { name: "New task" }));
    expect(useModalStore.getState()).toMatchObject({
      modal: "create-issue",
      data: { project_id: "project-1", workflow_id: `wf-${STUDIOS[0]!.key}` },
    });
    useModalStore.getState().close();
  });
});
