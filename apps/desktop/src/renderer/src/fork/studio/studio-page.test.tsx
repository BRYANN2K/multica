import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@multica/core/i18n/react";
import { useStudioStore } from "@multica/core/window";
import { getShortcutPlatform } from "@multica/core/shortcuts";
import type { Issue } from "@multica/core/types";
import { RESOURCES } from "@multica/views/locales";
import { StudioPage } from "./studio-page";
import { useStudioPage } from "./store";

const at = vi.hoisted(() => ({ guest: false, waits: false, kind: "document", push: vi.fn(), pulls: [] as object[], terminals: [] as object[], beside: null as { url: string } | null }));
vi.mock("../window/frame", async (original) => ({ ...(await original<object>()), useBesideTab: () => at.beside }));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<object>()),
  useQuery: (options: { queryKey: readonly unknown[] }) => ({
    isPending: false,
    data: JSON.stringify(options.queryKey).includes("pull") ? { pull_requests: at.pulls } : undefined,
  }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => at.guest }));
vi.mock("@multica/core/paths", async (original) => {
  const real = await original<typeof import("@multica/core/paths")>();
  return { ...real, useWorkspacePaths: () => real.paths.workspace("acme") };
});
vi.mock("@multica/views/navigation", () => ({ useNavigation: () => ({ push: at.push }) }));
vi.mock("@multica/views/issues/utils/status-label", () => ({ useStatusLabel: () => (key: string) => `«${key}»` }));
vi.mock("@multica/views/common/shortcut-keycaps", () => ({ ActionShortcutKeycaps: () => null }));
vi.mock("@multica/views/window", () => ({ useWindowHost: () => ({ terminals: at.terminals }) }));
vi.mock("@multica/views/task-chat", () => ({
  useWaitsForMe: () => at.waits,
  TaskChat: ({ banner, headerActions, lookedStepKey }: { banner: React.ReactNode; headerActions: React.ReactNode; lookedStepKey: string | null }) => (
    <section aria-label="chat" data-looked={lookedStepKey ?? ""}>
      {headerActions}
      {banner}
      <textarea aria-label="draft" />
    </section>
  ),
}));
vi.mock("@multica/views/window/task-frame", () => ({
  StepMark: () => null,
  useTaskStepBar: () => ({ steps: null }),
  StepBar: ({ onLook, lookedAt }: { onLook: (step: string | null) => void; lookedAt: string | null }) => (
    <button onClick={() => onLook("brouillon")}>bar:{lookedAt ?? "now"}</button>
  ),
  TaskStrip: ({ onSelect, onReselect }: { onSelect: (id: string, key: string) => void; onReselect: () => void }) => (
    <div data-testid="strip">
      <button onClick={() => onSelect("i-2", "ABC-2")}>other task</button>
      <button onClick={onReselect}>same task</button>
    </div>
  ),
  Trail: () => null,
}));
vi.mock("@multica/views/window/task-view", () => ({
  useCentreKind: () => at.kind,
  useTaskCanvasLiveContext: () => null,
  shownPull: (pulls: object[]) => pulls[0] ?? null,
  AfterTheFact: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>back to now</button>,
  TaskCentre: ({ sheet, lookedAt }: { sheet: boolean; lookedAt: string | null }) => <div data-testid="centre">{sheet ? "sheet" : `view:${lookedAt ?? "now"}`}</div>,
}));
vi.mock("@multica/views/window/studio-task", async (original) => ({
  ...(await original<object>()),
  AgentBar: () => <div data-testid="agent-bar" />,
  StepActions: ({ looking }: { looking: boolean }) => (looking ? null : <button>end the step</button>),
}));
vi.mock("./tools", () => ({
  ChangesTool: () => <div data-testid="tool">changes</div>,
  FilesTool: () => <div data-testid="tool">files</div>,
  BrowserTool: () => <div data-testid="tool">browser</div>,
  TerminalTool: () => <div data-testid="tool">terminal</div>,
}));

const issue = (over: Partial<Issue> = {}) =>
  ({ id: "i-1", identifier: "ABC-1", title: "A task", status: "atelier", updated_at: "2027-01-01", ...over }) as Issue;
const page = (over: Partial<Issue> = {}, workflowId = "wf-1") => (
  <I18nProvider locale="en" resources={RESOURCES}>
    <StudioPage issue={issue(over)} projectId="p" workflowId={workflowId} />
  </I18nProvider>
);
const rail = (name: string) => document.querySelector<HTMLButtonElement>(`[data-rail=${name}]`)!;
const side = () => document.querySelector("[data-slot=task-split]")!.getAttribute("data-side");
const lit = () => [...document.querySelectorAll("[data-rail][aria-pressed=true]")].map((button) => button.getAttribute("data-rail"));
const tool = () => screen.queryByTestId("tool")?.textContent ?? null;

beforeEach(() => {
  Object.assign(at, { guest: false, waits: false, kind: "document", pulls: [], terminals: [], beside: null });
  at.push.mockClear();
  useStudioStore.setState({ layouts: {}, browserChat: {} });
  useStudioPage.setState({ shown: "view", at: null, look: null, slot: null, page: null, files: {} });
});

describe("studio page", () => {
  it("shows one thing at a time in the viewer, never a third column", () => {
    render(page());
    expect(lit()).toEqual(["view"]);
    for (const name of ["changes", "files", "terminal"]) {
      fireEvent.click(rail(name));
      expect(tool()).toBe(name);
      expect(lit()).toEqual([name]);
      expect(side()).toBe("split");
    }
    fireEvent.click(rail("sheet"));
    expect(tool()).toBeNull();
    expect(screen.getByTestId("centre")).toHaveTextContent("sheet");
  });

  it("keeps a tool for the studio's next task, and gives way to the step's view in another studio", () => {
    const view = render(page());
    fireEvent.click(rail("terminal"));
    view.rerender(page({ id: "i-2" }));
    expect(tool()).toBe("terminal");
    view.rerender(page({ id: "i-9" }, "wf-2"));
    expect([tool(), lit()]).toEqual([null, ["view"]]);
    // A sheet is of one task.
    fireEvent.click(rail("sheet"));
    view.rerender(page({ id: "i-10" }, "wf-2"));
    expect(lit()).toEqual(["view"]);
  });

  it("opens a task that waits for the person on its step, whatever was shown before", () => {
    const first = render(page());
    fireEvent.click(rail("sheet"));
    first.unmount();
    const again = render(page());
    expect(lit()).toEqual(["sheet"]);
    again.unmount();
    at.waits = true;
    const view = render(page());
    expect(lit()).toEqual(["view"]);
    // What is asked for while it is open stays.
    fireEvent.click(rail("terminal"));
    expect(tool()).toBe("terminal");
    view.rerender(page({ id: "i-2" }));
    expect([tool(), lit()]).toEqual([null, ["view"]]);
  });

  it("folds the viewer from its lit button, and brings it back from any", () => {
    render(page());
    fireEvent.click(rail("files"));
    fireEvent.click(rail("files"));
    expect(side()).toBe("chat");
    expect(lit()).toEqual([]);
    fireEvent.click(rail("terminal"));
    expect([side(), tool()]).toEqual(["split", "terminal"]);
  });

  it("gives the chat the room from its own button, and keeps the draft", () => {
    render(page());
    const draft = screen.getByLabelText<HTMLTextAreaElement>("draft");
    fireEvent.change(draft, { target: { value: "not sent" } });
    fireEvent.click(screen.getByRole("button", { name: "Chat full screen" }));
    expect(side()).toBe("chat");
    fireEvent.click(screen.getByRole("button", { name: "Reopen the panel" }));
    expect(side()).toBe("split");
    expect(screen.getByLabelText("draft")).toBe(draft);
    expect(draft.value).toBe("not sent");
  });

  it("reads a page large, without the strip, until the chat is asked for", () => {
    render(page());
    fireEvent.click(rail("browser"));
    expect([side(), tool()]).toEqual(["view", "browser"]);
    expect(screen.queryByTestId("strip")).toBeNull();
    act(() => useStudioStore.getState().setBrowserChat("i-1", true));
    expect(side()).toBe("split");
    expect(screen.getByTestId("strip")).toBeTruthy();
    // The studio's own side was never changed by it.
    fireEvent.click(rail("view"));
    expect(side()).toBe("split");
  });

  it("keeps the chat and the strip when the page is read in the other pane", () => {
    at.beside = { url: "/acme/browser/task-i-1?url=http%3A%2F%2Flocalhost%3A3000" };
    render(page());
    fireEvent.click(rail("browser"));
    expect(side()).toBe("split");
    expect(screen.getByTestId("strip")).toBeTruthy();
  });

  it("remembers how each studio was left", () => {
    const view = render(page());
    fireEvent.click(rail("view"));
    expect(side()).toBe("chat");
    view.rerender(page({ id: "i-9" }, "wf-2"));
    expect(side()).toBe("split");
    view.rerender(page());
    expect(side()).toBe("chat");
  });

  it("looks back in the bar, the chat and the view, and stops when the task moves", () => {
    const view = render(page());
    fireEvent.click(rail("changes"));
    fireEvent.click(screen.getByText("bar:now"));
    expect(screen.getByText("bar:brouillon")).toBeTruthy();
    expect(screen.getByTestId("centre")).toHaveTextContent("view:brouillon");
    expect(screen.getByRole("region", { name: "chat" })).toHaveAttribute("data-looked", "brouillon");
    // Read only: what would move the task is not offered.
    expect(screen.queryByText("end the step")).toBeNull();
    // With the view out of sight, the chat holds the way back.
    fireEvent.click(rail("view"));
    fireEvent.click(screen.getByText("back to now"));
    expect(screen.getByText("bar:now")).toBeTruthy();
    fireEvent.click(screen.getByText("bar:now"));
    view.rerender(page({ status: "finition" }));
    expect(screen.getByText("bar:now")).toBeTruthy();
    expect(screen.getByText("end the step")).toBeTruthy();
  });

  it("says when the folded view changed, and not before", () => {
    const view = render(page());
    fireEvent.click(rail("view"));
    expect(document.querySelector("[data-rail-dot]")).toBeNull();
    view.rerender(page({ updated_at: "2027-01-02" }));
    expect(rail("view").querySelector("[data-rail-dot=changed]")).not.toBeNull();
    fireEvent.click(rail("view"));
    expect(document.querySelector("[data-rail-dot]")).toBeNull();
    // Another task is not a change of this one.
    fireEvent.click(rail("view"));
    view.rerender(page({ id: "i-2", updated_at: "2027-01-03" }));
    expect(document.querySelector("[data-rail-dot]")).toBeNull();
  });

  it("points at the view that already is the tool, then opens it apart", () => {
    at.kind = "changes";
    render(page());
    fireEvent.click(rail("changes"));
    expect(tool()).toBeNull();
    expect(lit()).toEqual(["view"]);
    fireEvent.click(rail("changes"));
    expect(tool()).toBe("changes");
  });

  it("counts the files and shows a terminal that runs", () => {
    at.pulls = [{ changed_files: 4, state: "open" }];
    at.terminals = [{ id: "task-i-1" }];
    render(page());
    expect(rail("changes")).toHaveAccessibleName("Changes, 4 changed files");
    expect(rail("terminal")).toHaveAccessibleName("Terminal, running");
  });

  it("offers a guest no code and no terminal", () => {
    at.guest = true;
    useStudioPage.setState({ shown: "terminal" });
    render(page());
    expect([...document.querySelectorAll("[data-rail]")].map((button) => button.getAttribute("data-rail"))).toEqual(["view", "sheet"]);
    expect(tool()).toBeNull();
  });

  it("goes to another task by its address, and opens the sheet of the one in hand", () => {
    render(page());
    fireEvent.click(screen.getByText("other task"));
    expect(at.push).toHaveBeenCalledWith("/acme/issues/ABC-2");
    fireEvent.click(screen.getByText("same task"));
    expect(lit()).toEqual(["sheet"]);
  });

  it("leaves a tool with Escape, except where Escape is for what is typed", () => {
    render(page());
    fireEvent.click(rail("files"));
    fireEvent.keyDown(screen.getByLabelText("draft"), { key: "Escape" });
    expect(tool()).toBe("files");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(tool()).toBeNull();
  });

  it("takes the chat's keys from wherever one types, and no one else hears them", () => {
    const heard = vi.fn();
    document.addEventListener("keydown", heard);
    render(page());
    const primary = getShortcutPlatform() === "macos" ? { metaKey: true } : { ctrlKey: true };
    fireEvent.keyDown(screen.getByLabelText("draft"), { key: "j", code: "KeyJ", ...primary });
    document.removeEventListener("keydown", heard);
    expect(side()).toBe("chat");
    expect(heard).not.toHaveBeenCalled();
  });
});
