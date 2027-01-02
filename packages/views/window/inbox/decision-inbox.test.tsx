// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { inboxKeys } from "@multica/core/inbox/queries";
import { issueKeys } from "@multica/core/issues/queries";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { usePilotPlaceStore } from "@multica/core/projects/plan-place-store";
import { useDecisionCount, useDecisionsByProject } from "../../projects/components/plan/use-decisions";
import { PAGES_WS, pagesAllHeld, pagesData, pagesDecisions, pagesIssueId, pagesTrain } from "../pages-fixture";
import { layOut, mountPage } from "../../test/window-pages";
import { StudioHomeLists } from "../studio/home-lists";
import { StudioInbox } from "./studio-inbox";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(layOut);
afterEach(() => {
  cleanup();
  usePilotPlaceStore.setState({ places: {} });
});

const LONG = { timeout: 20_000 };
/** What a badge in the dock and the project menu read, beside the page. */
function Counts() {
  const dock = useDecisionCount(PAGES_WS, true);
  const byProject = useDecisionsByProject(PAGES_WS, true);
  const menu = byProject && [...byProject.values()].reduce((a, b) => a + b, 0);
  return (
    <>
      <output data-testid="dock">{dock ?? "?"}</output>
      <output data-testid="menu">{menu ?? "?"}</output>
    </>
  );
}

const mount = (options: Parameters<typeof mountPage>[1] = {}) =>
  mountPage(
    <>
      <Counts />
      <StudioInbox inbox={<div>Les notifications</div>} />
    </>,
    { state: pagesDecisions(pagesData()), ...options },
  );

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-row-key]")];
const keys = () => rows().map((row) => row.dataset.rowKey!);
const current = () => rows().find((row) => row.getAttribute("aria-current"))!;
const ready = () => waitFor(() => expect(rows().length).toBeGreaterThan(5), LONG);
const header = () => document.querySelector<HTMLElement>('[data-slot="decision-header"]')!;

describe("what waits", () => {
  it("lists it the oldest first, everything the Plan counts and nothing that only informs", async () => {
    mount();
    await ready();
    const kinds = keys().map((key) => key.replace(/^chat:.*/, "chat").replace("issue-", ""));
    // Tasks 72 and 96 share one pull request: the one that waited longest stands for both.
    expect(kinds).toEqual(["200:review", "77:failed", "75:answer", "73:held", "74:notice", "98:review", "96:review", "83:review", "68:review", "chat"]);
    expect(screen.getByText("10 decisions, the oldest first")).toBeTruthy();
    // The informing notification is not a decision; it is on the notifications page.
    expect(screen.getByRole("link", { name: /Notifications/ }).getAttribute("href")).toContain("view=inbox");
  });

  it("counts the same from one fixture for the dock, the project menu and the list", async () => {
    mount();
    await ready();
    await waitFor(() => expect(screen.getByTestId("dock").textContent).toBe("10"), LONG);
    expect(screen.getByTestId("menu").textContent).toBe("10");
    expect(rows()).toHaveLength(10);
  });

  it("says that same number on the home", async () => {
    mountPage(
      <>
        <Counts />
        <StudioHomeLists wsId={PAGES_WS} />
      </>,
      { state: pagesDecisions(pagesData()) },
    );
    await waitFor(() => expect(screen.getByTestId("dock").textContent).toBe("10"), LONG);
    const home = await screen.findByRole("region", { name: "For you" }, LONG);
    await waitFor(() => expect(home.querySelector("header")!.textContent).toBe("For you10"), LONG);
  });

  it("counts a release once: the tasks one pull request carries", async () => {
    mount();
    await ready();
    const batched = rows().find((row) => row.dataset.rowKey === `${pagesIssueId(96)}:review`)!;
    expect(batched.textContent).toContain("Merge #12?");
    expect(batched.textContent).toContain("2 tasks");
    expect(keys()).not.toContain(`${pagesIssueId(72)}:review`);
    fireEvent.click(batched);
    const together = await screen.findByRole("region", { name: "Settled together" }, LONG);
    expect(within(together).getByRole("link").textContent).toContain("ESS-72");
  });

  it.each([
    ["a pull request by its branch", null, "On fusionne dans essai ?", "Fusionner dans essai"],
    ["a version by the name of its next place", "vitrine", "On met en vitrine ?", "Promouvoir en vitrine"],
    ["a version by its next branch without one", "", "On passe cette version sur public ?", "Promouvoir vers public"],
  ])("asks for %s, in the words of its button", async (_, name, asked, button) => {
    const roads = [{ key: "r", branches: [{ branch: "essai" }, { branch: "public", ...(name ? { name } : {}) }] }];
    mount({
      locale: "fr",
      planHost: { train: pagesTrain() },
      overrides: {
        listTimeline: pagesAllHeld,
        listProjectResources: () => ({ resources: [{ id: "r", resource_type: "github_repo", resource_ref: { url: "https://github.com/example/atelier", release_roads: roads } }], total: 1 }),
        getIssueVersion: () => ({ supported: true, included_in: [], version: name === null ? null : { id: "v", project_id: "project-1", road: roads[0], arrivals: [] } }),
      },
    });
    await ready();
    const row = () => rows().find((one) => one.dataset.rowKey === `${pagesIssueId(96)}:review`)!;
    await waitFor(() => expect(row().textContent).toContain(asked), LONG);
    fireEvent.click(row());
    await waitFor(() => expect(within(header()).getByRole("button", { name: button })).toBeTruthy(), LONG);
  });

  it("names each line by the studio and the step the workspace uses", async () => {
    mount();
    await ready();
    const line = rows().find((row) => row.dataset.rowKey === `${pagesIssueId(83)}:review`)!;
    expect(line.textContent).toContain("Remise");
    expect(line.textContent).toContain("Maquette");
  });
});

describe("the decision being read", () => {
  it("has its task, its steps, its view and its buttons, and opens it in its studio", async () => {
    mount();
    await ready();
    // The oldest is read first.
    expect(current().dataset.rowKey).toBe(`${pagesIssueId(200)}:review`);
    await waitFor(() => expect(header().textContent).toContain("AUT-200"), LONG);
    await waitFor(() => expect(within(header()).getByRole("button", { name: "Open in Envoi" })).toBeTruthy(), LONG);
    await waitFor(() => expect(screen.getByRole("toolbar", { name: "Steps of AUT-200" })).toBeTruthy(), LONG);
    await waitFor(() => expect(document.querySelector('[data-slot="task-centre"]')).toBeTruthy(), LONG);
  });

  it("puts a step's moves above its view, and offers to undo one", async () => {
    const { state } = mount();
    await ready();
    fireEvent.click(rows().find((row) => row.dataset.rowKey === `${pagesIssueId(68)}:review`)!);
    // The next step is the workflow's, named as the workspace names it.
    const move = await within(header()).findByRole("button", { name: /^Move to Regard/ }, LONG);
    const before = state.issues.find((i) => i.number === 68)!.status;
    fireEvent.click(move);
    await waitFor(() => expect(state.issues.find((i) => i.number === 68)!.status).not.toBe(before), LONG);
    const { workspaceUndoStack } = await import("@multica/core/undo");
    await waitFor(() => expect(workspaceUndoStack.hasUndo(PAGES_WS)).toBe(true), LONG);
    await act(() => workspaceUndoStack.undoLatest(PAGES_WS).then(() => {}));
    await waitFor(() => expect(state.issues.find((i) => i.number === 68)!.status).toBe(before), LONG);
  });

  it("merges from above the review, or sends it back, and reads the next one", async () => {
    const before = useDiscussionStore.getState().settings;
    useDiscussionStore.setState({ settings: { ...before, holdToMerge: false } });
    try {
      const train = pagesTrain();
      mount({ planHost: { train }, overrides: { listTimeline: pagesAllHeld } });
      await ready();
      fireEvent.click(rows().find((row) => row.dataset.rowKey === `${pagesIssueId(96)}:review`)!);
      const merge = () => within(header()).getByRole("button", { name: "Merge into essai" });
      // Another button takes its place once the merge is ready.
      await waitFor(() => expect(merge()).toHaveProperty("disabled", false), LONG);
      expect(within(header()).getByRole("button", { name: /^Send back to Frappe/ })).toBeTruthy();
      // What settles it comes last.
      expect(within(header()).getAllByRole("button").at(-1)).toBe(merge());
      const at = keys().indexOf(`${pagesIssueId(96)}:review`);
      const next = keys()[at + 1];
      fireEvent.click(merge());
      await waitFor(() => expect(train.started.map(({ cars }) => cars.map(({ number }) => number))).toEqual([[12]]), LONG);
      await waitFor(() => expect(current().dataset.rowKey).toBe(next), LONG);
    } finally {
      useDiscussionStore.setState({ settings: before });
    }
  });

  it("answers J, K and Enter, and keeps its place", async () => {
    const { push } = mount();
    await ready();
    act(() => void fireEvent.keyDown(document.body, { key: "j" }));
    await waitFor(() => expect(current().dataset.rowKey).toBe(`${pagesIssueId(77)}:failed`));
    expect(document.activeElement).toBe(current());
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "j" }));
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "k" }));
    await waitFor(() => expect(current().dataset.rowKey).toBe(`${pagesIssueId(77)}:failed`));
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "Enter" }));
    expect(push).toHaveBeenCalledWith("/synthetic/issues/ESS-77");
  });
});

describe("live", () => {
  it("drops a decision taken elsewhere and reads the next one", async () => {
    const { state, client } = mount();
    await ready();
    fireEvent.click(rows().find((row) => row.dataset.rowKey === `${pagesIssueId(83)}:review`)!);
    // Someone else moved it on.
    state.issues = state.issues.map((i) => (i.number === 83 ? { ...i, status: "done", status_category: "done" } : i));
    await act(() => client().invalidateQueries({ queryKey: issueKeys.tableAll(PAGES_WS) }));
    await waitFor(() => expect(keys()).not.toContain(`${pagesIssueId(83)}:review`), LONG);
    // What took its place is read.
    expect(current().dataset.rowKey).toBe(`${pagesIssueId(68)}:review`);
    expect(screen.getByText("9 decisions, the oldest first")).toBeTruthy();
  });

  it("takes in a new question as it arrives", async () => {
    const { state, client } = mount({ state: { inbox: [] } });
    await waitFor(() => expect(rows().length).toBeGreaterThan(0), LONG);
    expect(keys()).not.toContain(`${pagesIssueId(75)}:answer`);
    state.inbox = pagesDecisions(pagesData()).inbox!;
    await act(() => client().invalidateQueries({ queryKey: inboxKeys.all(PAGES_WS) }));
    await waitFor(() => expect(keys()).toContain(`${pagesIssueId(75)}:answer`), LONG);
  });
});

describe("states", () => {
  it("says when nothing waits", async () => {
    mount({ tasks: [], state: {} });
    await waitFor(() => expect(screen.getByTestId("inbox-settled")).toBeTruthy(), LONG);
    expect(screen.getByText("0 decisions, the oldest first")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("dock").textContent).toBe("0"), LONG);
  });

  it("shows it is loading, then says when it could not, and tries again", async () => {
    let down = true;
    const data = pagesData();
    mount({
      overrides: {
        listIssues: () => {
          if (down) throw new Error("offline");
          return { issues: data.issues, total: data.issues.length };
        },
      },
      state: {},
    });
    expect(screen.getByTestId("inbox-loading")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("could not be loaded"), LONG);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: /Retry|Try again/ }));
    await waitFor(() => expect(rows().length).toBeGreaterThan(0), LONG);
  });

  it("keeps guests and a link to a notification on the notifications", async () => {
    mount({ role: "guest" });
    await waitFor(() => expect(screen.getByText("Les notifications")).toBeTruthy(), LONG);
    cleanup();
    mount({ search: "view=inbox" });
    await waitFor(() => expect(screen.getByText("Les notifications")).toBeTruthy(), LONG);
  });
});
