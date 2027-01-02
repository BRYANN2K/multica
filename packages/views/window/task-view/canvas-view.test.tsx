// @vitest-environment jsdom
import { useEffect, useImperativeHandle } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, onTestFinished } from "vitest";
import { ApiError } from "@multica/core/api";
import type { CanvasFrameSummary, CanvasOverviewSummary, CanvasSelectionSnapshot } from "@multica/core/design-canvas";
import { getTestResources } from "../../test/i18n";
import type { DesignCanvasHost, DesignCanvasSurfaceHandle, DesignCanvasSurfaceProps } from "../../platform";
import { StepActions } from "../studio-task";
import { useTaskWorkflow } from "../../issues/components/task-flow";
import { DecisionCard } from "../../task-chat/decision-card";
import { setDeliveryClient } from "@multica/core/delivery/client";
import { useModalStore } from "@multica/core/modals";
import { fixtureClient } from "../../delivery/fixtures";
import { DocumentView } from "./document-view";
import { CanvasDocumentsView } from "./canvas-docs-view";
import { useTaskCanvasLiveContext, useTaskCanvasLiveStore } from "./canvas-live-context-store";
import { CanvasView } from "./canvas-view";
import { FixtureWorkspace } from "./fixture-workspace";
import { CRITERIA, fixtureApi, fixtureData, type FixtureOptions } from "./fixtures";
import { TaskCentre } from "./task-view";

afterEach(() => {
  cleanup();
  useTaskCanvasLiveStore.getState().reset();
});

const CANVAS_URL = "https://canvas.example.com/c/demo_1";

const FRAME_A: CanvasFrameSummary = {
  id: "fr_1",
  canvasId: "demo_1",
  name: "K1 · Order intake",
  width: 1440,
  height: 900,
  updatedAt: 1_798_826_642_935,
  approval: { status: "needs_review", statusId: "review", category: "review" },
  noteCount: 2,
};

function selectionFor(frame: CanvasFrameSummary | null, overrides: Partial<CanvasSelectionSnapshot> = {}): CanvasSelectionSnapshot {
  const href = frame ? `${CANVAS_URL}?frame=${frame.id}` : CANVAS_URL;
  return {
    location: frame ? { canvasId: "demo_1", frameId: frame.id } : { canvasId: "demo_1" },
    href,
    frame,
    elementName: null,
    canvasName: "Studio Canvas",
    liveContext: frame
      ? { key: `demo_1:${frame.id}`, label: frame.name, detail: "Frame", href }
      : { key: "demo_1", label: "Studio Canvas", detail: "Canvas", href },
    signedOut: false,
    ...overrides,
  };
}

function makeFakeSurface(initialSelection: CanvasSelectionSnapshot | null) {
  return function FakeSurface({ onSelectionChange, onSurfaceStateChange }: DesignCanvasSurfaceProps) {
    useEffect(() => {
      onSurfaceStateChange?.({
        url: initialSelection?.href ?? CANVAS_URL,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: initialSelection?.signedOut ? "signed-out" : null,
      });
      if (initialSelection) onSelectionChange?.(initialSelection);
    }, [onSelectionChange, onSurfaceStateChange]);
    return <div data-testid="fake-canvas-surface">Live canvas surface</div>;
  };
}

function LiveContextProbe({ issueId }: { issueId: string }) {
  const ctx = useTaskCanvasLiveContext(issueId);
  return <output data-testid="live-context">{ctx ? `${ctx.label}|${ctx.href}` : "none"}</output>;
}

describe("CanvasView", () => {
  it("explains when no canvas is linked and leads to the project setting", async () => {
    const push = vi.fn();
    const data = fixtureData({
      steps: [
        { key: "sketch", name: "Sketch", view: "canvas" },
        { key: "ship_it", name: "Publish" },
      ],
      status: "sketch",
      canvasUrl: null,
    });
    const api = fixtureApi(data);

    render(
      <FixtureWorkspace
        api={api}
        locale="en"
        resources={getTestResources("en")}
        navigation={{
          push,
          replace: () => {},
          back: () => {},
          pathname: "/synthetic/issues/ABC-74",
          searchParams: new URLSearchParams(),
          hash: "",
          getShareableUrl: (p) => p,
        }}
      >
        <CanvasView issue={data.issue as never} stepName="Sketch" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );

    expect(await screen.findByText("No design canvas is linked to this project.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Project settings" }));
    expect(push).toHaveBeenCalledWith("/synthetic/projects/project-1");
  });

  it("refuses a non-HTTPS canvas address outside localhost", async () => {
    const Surface = vi.fn(makeFakeSurface(selectionFor(FRAME_A)));
    const data = fixtureData({
      steps: [{ key: "sketch", name: "Sketch", view: "canvas" }],
      status: "sketch",
      canvasUrl: "http://canvas.example.com/c/insec_1",
    });

    render(
      <FixtureWorkspace
        api={fixtureApi(data)}
        locale="en"
        resources={getTestResources("en")}
        designCanvasHost={{ Surface }}
      >
        <CanvasView issue={data.issue as never} stepName="Sketch" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );

    expect(await screen.findByText("This canvas address is not secure.")).toBeDefined();
    expect(Surface).not.toHaveBeenCalled();
  });

  it("shows a link to open the canvas on the web app when no desktop Surface exists", async () => {
    const data = fixtureData({
      steps: [{ key: "sketch", name: "Sketch", view: "canvas" }],
      status: "sketch",
      canvasUrl: CANVAS_URL,
    });

    render(
      <FixtureWorkspace api={fixtureApi(data)} locale="en" resources={getTestResources("en")}>
        <CanvasView issue={data.issue as never} stepName="Sketch" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );

    const link = await screen.findByRole("link", { name: "Open canvas" });
    expect(link.getAttribute("href")).toBe(CANVAS_URL);
  });

  it("updates task liveContext from surface selection and sends 'read my notes' steering any running agent", async () => {
    const createComment = vi.fn(async () => ({ id: "c-new", content: "ok" }));
    const data = fixtureData({
      steps: [
        { key: "craft", name: "Craft", view: "canvas" },
        { key: "next_step", name: "Next step" },
      ],
      status: "craft",
      canvasUrl: CANVAS_URL,
      running: true,
    });
    const api = fixtureApi(data, { createComment: createComment as never });

    render(
      <FixtureWorkspace
        api={api}
        locale="en"
        resources={getTestResources("en")}
        designCanvasHost={{ Surface: makeFakeSurface(selectionFor(FRAME_A)) }}
      >
        <CanvasView issue={data.issue as never} stepName="Craft" readOnly={false} guest={false} onOpenSheet={() => {}} />
        <LiveContextProbe issueId={data.issue.id} />
      </FixtureWorkspace>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("live-context").textContent).toBe(`${FRAME_A.name}|${CANVAS_URL}?frame=${FRAME_A.id}`),
    );

    const readNotesBtn = screen.getByRole("button", { name: /Read my notes on this frame/ });
    expect(readNotesBtn.hasAttribute("disabled")).toBe(false);
    fireEvent.click(readNotesBtn);

    await waitFor(() => expect(createComment).toHaveBeenCalledTimes(1));
    const [issueIdArg, contentArg, , , , , steerTaskIdsArg] = createComment.mock.calls[0] as unknown as [
      string,
      string,
      unknown,
      unknown,
      unknown,
      unknown,
      string[] | undefined,
    ];
    expect(issueIdArg).toBe(data.issue.id);
    expect(contentArg).toContain(`${CANVAS_URL}?frame=${FRAME_A.id}`);
    // Active run is steered so no second agent starts.
    expect(steerTaskIdsArg).toEqual([data.task!.id]);
  });

  it("disables 'read my notes' when 0 notes are known cheaply", async () => {
    const data = fixtureData({
      steps: [{ key: "craft", name: "Craft", view: "canvas" }],
      status: "craft",
      canvasUrl: CANVAS_URL,
    });
    const zeroNoteFrame: CanvasFrameSummary = { ...FRAME_A, noteCount: 0 };

    render(
      <FixtureWorkspace
        api={fixtureApi(data)}
        locale="en"
        resources={getTestResources("en")}
        designCanvasHost={{ Surface: makeFakeSurface(selectionFor(zeroNoteFrame)) }}
      >
        <CanvasView issue={data.issue as never} stepName="Craft" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );

    await screen.findByTestId("fake-canvas-surface");
    const btn = screen.getByRole("button", { name: /Read my notes on this frame/ });
    expect(btn.hasAttribute("disabled")).toBe(true);
  });
});

describe("Canvas approval flow", () => {
  function renderForApproval(
    hostOverrides: Partial<DesignCanvasHost>,
    apiOverrides: Record<string, (...args: never[]) => unknown> = {},
    options: FixtureOptions = {},
  ) {
    const data = fixtureData({
      steps: [
        { key: "craft", name: "Atelier", view: "canvas" },
        { key: "handoff", name: "Handoff" },
      ],
      status: "craft",
      canvasUrl: CANVAS_URL,
      ...options,
    });
    const updateIssue = vi.fn(async (_id: string, body: unknown) => ({ ...data.issue, ...(body as object) }));
    const api = fixtureApi(data, { updateIssue: updateIssue as never, ...apiOverrides });
    const host: DesignCanvasHost = {
      Surface: makeFakeSurface(selectionFor(FRAME_A)),
      ...hostOverrides,
    };

    const view = render(
      <FixtureWorkspace api={api} locale="en" resources={getTestResources("en")} designCanvasHost={host}>
        <CanvasView issue={data.issue as never} stepName="Atelier" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );
    return { ...view, updateIssue, data };
  }

  it("never approves on load, warns about automations, approves canvas first with exact expectedUpdatedAt, and guards double-click", async () => {
    let resolveApprove!: (value: unknown) => void;
    const approveFrame = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveApprove = resolve;
        }),
    );
    const { updateIssue } = renderForApproval({ approveFrame: approveFrame as never });

    await screen.findByTestId("fake-canvas-surface");
    expect(approveFrame).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/may start automations configured on that canvas/i)).toBeDefined();

    // Double-click confirmation button -> only ONE canvas approve call fires.
    const confirmBtns = screen.getAllByRole("button", { name: "Approve" });
    const confirm = confirmBtns.at(-1)!;
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    await waitFor(() => expect(approveFrame).toHaveBeenCalledTimes(1));
    expect(approveFrame).toHaveBeenCalledWith({
      canvasUrl: CANVAS_URL,
      frameId: FRAME_A.id,
      expectedUpdatedAt: FRAME_A.updatedAt,
      statusId: undefined,
    });
    // Task has not moved before canvas approval resolves.
    expect(updateIssue).not.toHaveBeenCalled();

    resolveApprove({ ok: true, frame: { ...FRAME_A, updatedAt: FRAME_A.updatedAt + 100 } });
    await waitFor(() => expect(updateIssue).toHaveBeenCalledTimes(1));
    expect(updateIssue).toHaveBeenCalledWith("issue-1", { status: "handoff", expected_revision: 3 });
  });

  it("handles stale version (409) by approving nothing, not moving task, and showing the latest version", async () => {
    const freshFrame: CanvasFrameSummary = { ...FRAME_A, updatedAt: FRAME_A.updatedAt + 5000 };
    const approveFrame = vi.fn(async () => ({
      ok: false as const,
      kind: "conflict" as const,
      error: "Changed since viewed",
      currentFrame: freshFrame,
    }));
    const { updateIssue } = renderForApproval({ approveFrame });

    await screen.findByTestId("fake-canvas-surface");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" }).at(-1)!);

    expect(await screen.findByText(/changed since you viewed it/i)).toBeDefined();
    expect(updateIssue).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Approve latest version" })).toBeDefined();
  });

  it("does not move task when canvas approval fails (first half)", async () => {
    const approveFrame = vi.fn(async () => ({
      ok: false as const,
      kind: "offline" as const,
      error: "Network error",
    }));
    const { updateIssue } = renderForApproval({ approveFrame });

    await screen.findByTestId("fake-canvas-surface");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" }).at(-1)!);

    expect(await screen.findByText("Network error")).toBeDefined();
    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("reports partial failure when canvas approves but task move fails, and retries ONLY the second half", async () => {
    const approveFrame = vi.fn(async () => ({
      ok: true as const,
      frame: { ...FRAME_A, updatedAt: FRAME_A.updatedAt + 10 },
    }));
    const updateIssue = vi
      .fn()
      .mockRejectedValueOnce(new Error("server unavailable"))
      .mockResolvedValueOnce({ id: "issue-1", status: "handoff" });

    renderForApproval({ approveFrame }, { updateIssue: updateIssue as never });

    await screen.findByTestId("fake-canvas-surface");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" }).at(-1)!);

    expect(await screen.findByText(/Approved in the design canvas, but the task was not moved to Handoff/i)).toBeDefined();
    expect(approveFrame).toHaveBeenCalledTimes(1);
    expect(updateIssue).toHaveBeenCalledTimes(1);

    // Retry only moves the task; never re-approves in the canvas!
    fireEvent.click(screen.getByRole("button", { name: "Move task to Handoff" }));
    await waitFor(() => expect(updateIssue).toHaveBeenCalledTimes(2));
    expect(approveFrame).toHaveBeenCalledTimes(1);
  });
});

describe("Approval while the task or the canvas changes", () => {
  const STEPS_ABC = [
    { key: "craft", name: "Atelier", view: "canvas" },
    { key: "check", name: "Gegenprobe" },
    { key: "handoff", name: "Handoff" },
    { key: "late", name: "Später" },
  ];

  function setup(options: FixtureOptions = {}, more: { selection?: CanvasSelectionSnapshot; approveFrame?: DesignCanvasHost["approveFrame"]; updateIssue?: unknown } = {}) {
    const data = fixtureData({ steps: STEPS_ABC, status: "craft", canvasUrl: CANVAS_URL, ...options });
    const updateIssue = vi.fn(
      (more.updateIssue as never) ?? (async (_id: string, patch: object) => Object.assign(data.issue, patch)),
    );
    const approveFrame = vi.fn(more.approveFrame ?? (async () => ({ ok: true as const, frame: FRAME_A })));
    const Surface = makeFakeSurface(more.selection ?? selectionFor(FRAME_A));
    const tree = (issue: object) => (
      <FixtureWorkspace api={fixtureApi(data, { updateIssue: updateIssue as never })} locale="en" resources={getTestResources("en")} designCanvasHost={{ Surface, approveFrame }}>
        <CanvasView issue={issue as never} stepName="Atelier" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>
    );
    const view = render(tree(data.issue));
    return { data, updateIssue, approveFrame, tree, ...view };
  }
  const openDialog = async () => {
    await screen.findByTestId("fake-canvas-surface");
    const button = await screen.findByRole("button", { name: "Approve" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
  };
  const confirm = () => fireEvent.click(screen.getAllByRole("button", { name: "Approve" }).at(-1)!);

  it("approves nothing when someone else moved the task while the dialog was open", async () => {
    const { data, tree, rerender, updateIssue, approveFrame } = setup();
    await openDialog();
    data.issue.status = "handoff";
    rerender(tree({ ...data.issue }));
    // Still about the step the person saw, not the one after the new one.
    expect(screen.getByRole("dialog").textContent).toContain("Gegenprobe");
    confirm();
    expect(await screen.findByText(/was moved to Handoff meanwhile. Nothing was approved/)).toBeDefined();
    expect(approveFrame).not.toHaveBeenCalled();
    expect(updateIssue).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Move task/ })).toBeNull();
  });

  it("leaves the task where somebody put it while the canvas was approving", async () => {
    let answer!: () => void;
    const { data, updateIssue, approveFrame } = setup({}, {
      approveFrame: () => new Promise((resolve) => (answer = () => resolve({ ok: true, frame: FRAME_A }))),
    });
    await openDialog();
    confirm();
    await waitFor(() => expect(approveFrame).toHaveBeenCalled());
    data.issue.status = "late";
    answer();
    expect(await screen.findByText(/Approved in the design canvas. The task had been moved to Später/)).toBeDefined();
    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("still moves the task when only something else of it changed", async () => {
    let calls = 0;
    const { data, updateIssue } = setup({}, {
      updateIssue: async (_id: string, patch: object) => {
        if (calls++ === 0) {
          data.issue.revision = 4;
          throw new ApiError("changed", 409, "Conflict", { code: "revision_conflict" });
        }
        return Object.assign(data.issue, patch);
      },
    });
    await openDialog();
    confirm();
    await waitFor(() => expect(updateIssue).toHaveBeenCalledTimes(2));
    expect(updateIssue).toHaveBeenLastCalledWith("issue-1", { status: "check", expected_revision: 4 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the dialog when the person is signed out of the canvas behind it", async () => {
    const { data, tree, rerender } = setup();
    await openDialog();
    act(() => {
      useTaskCanvasLiveStore.getState().setSelection(data.issue.id, CANVAS_URL, selectionFor(null, { signedOut: true }));
    });
    rerender(tree({ ...data.issue }));
    expect(screen.getByRole("dialog").textContent).toContain("K1 · Order intake");
  });

  it.each([
    ["forbidden", /role on this canvas/],
    ["busy", /still being drawn/],
  ] as const)("says why the canvas refused: %s", async (kind, words) => {
    const { updateIssue } = setup({}, { approveFrame: async () => ({ ok: false, kind, error: "raw" }) });
    await openDialog();
    confirm();
    expect(await screen.findByText(words)).toBeDefined();
    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("leaves its actions to the studio's header, which approves with the canvas's own status", async () => {
    const approved = { ...FRAME_A, updatedAt: FRAME_A.updatedAt + 9 };
    const applyFrame = vi.fn();
    const Surface = ({ onSelectionChange, surfaceRef }: DesignCanvasSurfaceProps) => {
      useImperativeHandle(surfaceRef, () => ({ applyFrame }) as unknown as DesignCanvasSurfaceHandle);
      useEffect(() => onSelectionChange?.(selectionFor(FRAME_A)), [onSelectionChange]);
      return <div data-testid="fake-canvas-surface" />;
    };
    const overview = {
      id: "demo_1", name: "Studio Canvas", role: "edit", frames: [], components: [], tokens: [],
      frameStatuses: [{ id: "st-a", name: "Entwurf", category: "draft" }, { id: "st-b", name: "Abgenommen", category: "approved" }],
    } as unknown as CanvasOverviewSummary;
    const approveFrame = vi.fn(async () => ({ ok: true as const, frame: approved }));
    const data = fixtureData({ steps: STEPS_ABC, status: "craft", canvasUrl: CANVAS_URL, pull: null });
    const updateIssue = vi.fn(async (_id: string, patch: object) => Object.assign(data.issue, patch));
    render(
      <FixtureWorkspace
        api={fixtureApi(data, { updateIssue: updateIssue as never })}
        locale="en"
        resources={getTestResources("en")}
        designCanvasHost={{ Surface, approveFrame, readCanvasFrames: async () => ({ ok: true, overview }) }}
      >
        <header>
          <StepActions issue={data.issue as never} canvas />
        </header>
        <CanvasView issue={data.issue as never} stepName="Atelier" readOnly={false} guest={false} actionsElsewhere onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );
    await screen.findByTestId("fake-canvas-surface");
    await screen.findByRole("button", { name: "Approve" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(false));
    // One of each, in the header.
    for (const name of ["Approve", /notes on this frame/, /Gegenprobe/]) {
      expect(screen.getByRole("button", { name }).closest("header")).not.toBeNull();
    }
    act(() => useTaskCanvasLiveStore.getState().setUnavailable("issue-1", true));
    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);
    act(() => useTaskCanvasLiveStore.getState().setUnavailable("issue-1", false));

    await openDialog();
    confirm();
    await waitFor(() => expect(updateIssue).toHaveBeenCalledWith("issue-1", { status: "check", expected_revision: 3 }));
    expect(approveFrame).toHaveBeenCalledWith({ canvasUrl: CANVAS_URL, frameId: "fr_1", expectedUpdatedAt: FRAME_A.updatedAt, statusId: "st-b" });
    expect(applyFrame).toHaveBeenCalledWith(approved);
  });

  it("approves from the chat's card as the header does, and offers no approval without a frame", async () => {
    const data = fixtureData({ steps: STEPS_ABC, status: "craft", canvasUrl: CANVAS_URL, pull: null, description: "A text of its own." });
    const updateIssue = vi.fn(async (_id: string, patch: object) => Object.assign(data.issue, patch));
    const approveFrame = vi.fn(async () => ({ ok: true as const, frame: FRAME_A }));
    const Card = () => <DecisionCard issue={data.issue as never} workflow={useTaskWorkflow(data.issue as never)} been={[]} />;
    render(
      <FixtureWorkspace
        api={fixtureApi(data, { updateIssue: updateIssue as never })}
        locale="en"
        resources={getTestResources("en")}
        designCanvasHost={{ Surface: makeFakeSurface(null), approveFrame }}
      >
        <Card />
      </FixtureWorkspace>,
    );
    // Nothing of the canvas is known: moving on is all there is, under its own name.
    await screen.findByRole("button", { name: /Gegenprobe/ });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    act(() => useTaskCanvasLiveStore.getState().setSelection("issue-1", CANVAS_URL, selectionFor(FRAME_A)));
    expect(screen.queryByRole("button", { name: /Gegenprobe/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect((await screen.findByRole("dialog")).textContent).toContain("K1 · Order intake");
    expect(updateIssue).not.toHaveBeenCalled();
    confirm();
    await waitFor(() => expect(updateIssue).toHaveBeenCalledWith("issue-1", { status: "check", expected_revision: 3 }));
    expect(approveFrame).toHaveBeenCalledWith(expect.objectContaining({ canvasUrl: CANVAS_URL, frameId: "fr_1", expectedUpdatedAt: FRAME_A.updatedAt }));
  });

  describe("on the last step of a studio that another follows", () => {
    const steps = [
      { key: "a1", name: "Entwurf" },
      { key: "a2", name: "Tafel", view: "canvas", back: "a1", handler: { type: "member", id: "me" } },
      { key: "a3", name: "Erledigt", category: "done" },
    ];
    const studios = [
      { key: "eins", name: "Werkstatt", icon: "hammer", color: "#3b82f6", steps },
      { key: "zwei", name: "Übergabe", icon: "truck", color: "#22c55e", steps: [{ key: "b1", name: "Los" }] },
    ];
    const Card = ({ issue }: { issue: never }) => <DecisionCard issue={issue} workflow={useTaskWorkflow(issue)} been={["a1"]} />;
    const filled = () => screen.getAllByRole("button").filter((button) => button.className.includes("bg-primary")).map((button) => button.textContent);

    it.each([
      ["the header", (issue: never) => <StepActions issue={issue} canvas />],
      ["the chat's card", (issue: never) => <Card issue={issue} />],
    ])("approves the frame, then passes the task on, from %s", async (_name, ui) => {
      const before = setDeliveryClient(fixtureClient({}));
      onTestFinished(() => void setDeliveryClient(before));
      useModalStore.getState().close();
      const frame = { ...FRAME_A, approval: { status: "needs_review", category: "review" } } as never as typeof FRAME_A;
      const signed = { ...FRAME_A, updatedAt: FRAME_A.updatedAt + 1, approval: { status: "ready_for_dev", category: "approved" } } as never as typeof FRAME_A;
      const data = fixtureData({ steps, studios, status: "a2", canvasUrl: CANVAS_URL, pull: null, description: "" });
      const updateIssue = vi.fn();
      const approveFrame = vi.fn(async () => ({ ok: true as const, frame: signed }));
      render(
        <FixtureWorkspace api={fixtureApi(data, { updateIssue: updateIssue as never })} locale="en" resources={getTestResources("en")} designCanvasHost={{ Surface: makeFakeSurface(null), approveFrame }}>
          {ui(data.issue as never)}
        </FixtureWorkspace>,
      );
      await screen.findByRole("button", { name: "Pass on to Übergabe" });
      // Without a frame there is nothing to approve first.
      expect(filled()).toEqual(["Pass on to Übergabe"]);
      act(() => useTaskCanvasLiveStore.getState().setSelection("issue-1", CANVAS_URL, selectionFor(frame)));
      await waitFor(() => expect(filled()).toEqual(["Approve"]));

      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      expect((await screen.findByRole("dialog")).textContent).toContain("stays here until you pass it on");
      confirm();
      await waitFor(() => expect(useModalStore.getState()).toMatchObject({ modal: "issue-pass", data: { issueId: "issue-1" } }));
      expect(approveFrame).toHaveBeenCalledTimes(1);
      expect(updateIssue).not.toHaveBeenCalled();
      // Closed without passing: the frame stays approved, the passing is what is left.
      act(() => useModalStore.getState().close());
      await waitFor(() => expect(filled()).toEqual(["Pass on to Übergabe"]));
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: /Erledigt/ })).toBeNull();
    });
  });

  it("does not take a frame of another canvas of the same site for the project's", async () => {
    const selection = selectionFor(FRAME_A, { location: { canvasId: "other_9", frameId: "fr_1" } });
    setup({}, { selection });
    await screen.findByTestId("fake-canvas-surface");
    await screen.findByText("Start Gegenprobe");
    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("The step that follows", () => {
  function setup(options: FixtureOptions, props: { readOnly?: boolean; guest?: boolean } = {}) {
    const data = fixtureData({ canvasUrl: CANVAS_URL, ...options });
    const updateIssue = vi.fn(async (_id: string, patch: object) => Object.assign(data.issue, patch));
    render(
      <FixtureWorkspace api={fixtureApi(data, { updateIssue: updateIssue as never })} locale="fr" resources={getTestResources("fr")} designCanvasHost={{ Surface: makeFakeSurface(selectionFor(FRAME_A)) }}>
        <CanvasView issue={data.issue as never} stepName="x" readOnly={!!props.readOnly} guest={!!props.guest} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );
    return { data, updateIssue };
  }
  const steps = [
    { key: "k1", name: "画面", view: "canvas" },
    { key: "k2", name: "確認", lanes: ["lang"] },
    { key: "k3", name: "引き渡し", handler: { type: "member", id: "me" } },
  ];

  it("offers the next step of the task's lane by its own name, and moves there", async () => {
    const { updateIssue } = setup({ steps, status: "k1", lanes: ["kurz", "lang"], lane: "lang" });
    fireEvent.click(await screen.findByRole("button", { name: "Lancer 確認" }));
    await waitFor(() => expect(updateIssue).toHaveBeenCalledWith("issue-1", { status: "k2", expected_revision: 3 }));
  });

  it("passes over a step the lane does not take, and does not promise a start nobody makes", async () => {
    setup({ steps, status: "k1", lanes: ["kurz", "lang"], lane: "kurz" });
    expect(await screen.findByRole("button", { name: "Passer à 引き渡し" })).toBeDefined();
  });

  it.each([
    ["one step", { steps: [steps[0]!], status: "k1" }, {}],
    ["the last step", { steps: [{ key: "a", name: "A" }, steps[0]!], status: "k1" }, {}],
    ["a past step", { steps, status: "k1" }, { readOnly: true }],
    ["a guest", { steps, status: "k1" }, { guest: true, readOnly: true }],
  ])("offers nothing on %s", async (_name, options, props) => {
    setup(options, props);
    await screen.findByTestId("fake-canvas-surface");
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.querySelector('[data-slot="canvas-next-step"]')).toBeNull();
  });
});

describe("CanvasDocumentsView (design documents) and non-hardcoded workspaces", () => {
  it("shows task frames, thumbnails, server status names, missing brief states, and deliverables", async () => {
    const description = [
      `Linked screen: ${CANVAS_URL}?frame=fr_1`,
      `- **K1 · Order intake**: Normal, Empty, Damaged photo`,
    ].join("\n");
    const data = fixtureData({
      steps: [
        { key: "k_1", name: "Dokumentation" },
      ],
      status: "k_1",
      description,
      canvasUrl: CANVAS_URL,
    });
    const readCanvasFrames = vi.fn(async () => ({
      ok: true as const,
      overview: {
        id: "demo_1",
        name: "Katalog",
        role: "edit",
        frames: [
          { ...FRAME_A, name: "K1 · Order intake" },
          { ...FRAME_A, id: "fr_2", name: "K1 · Order intake Empty" },
        ],
        frameStatuses: [
          { id: "review", name: "Zur Prüfung", category: "review" as const },
          { id: "approved", name: "Freigegeben", category: "approved" as const },
        ],
      },
    }));
    const readThumbnail = vi.fn(async () => ({
      ok: true as const,
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    }));

    render(
      <FixtureWorkspace
        api={fixtureApi(data)}
        locale="en"
        resources={getTestResources("en")}
        designCanvasHost={{ readCanvasFrames, readThumbnail }}
      >
        <CanvasDocumentsView
          issue={data.issue as never}
          stepName="Dokumentation"
          readOnly={false}
          guest={false}
          onOpenSheet={() => {}}
        />
      </FixtureWorkspace>,
    );

    expect(await screen.findByText("K1 · Order intake")).toBeDefined();
    expect(screen.getByText("Zur Prüfung")).toBeDefined();
    expect(screen.getByText("Damaged photo: missing")).toBeDefined();
    expect(screen.getByText("1 state missing")).toBeDefined();
    // Nothing was delivered as a file: no empty block says so.
    expect(screen.queryByText("Deliverables")).toBeNull();
    await waitFor(() => expect(screen.getByAltText("K1 · Order intake")).toBeDefined());
  });

  it.each([
    ["after the canvas", [{ key: "uno", name: "Uno", view: "canvas" }, { key: "dos", name: "Dos", view: "document" }], true],
    ["before the canvas", [{ key: "dos", name: "Dos", view: "document" }, { key: "uno", name: "Uno", view: "canvas" }], false],
    ["without a canvas step", [{ key: "uno", name: "Uno", view: "preview" }, { key: "dos", name: "Dos" }], false],
  ])("a document step %s", async (_where, steps, designed) => {
    const data = fixtureData({ canvasUrl: CANVAS_URL, description: `${CANVAS_URL}?frame=fr_1`, steps, status: "dos" } as FixtureOptions);
    render(
      <FixtureWorkspace api={fixtureApi(data)} locale="en" resources={getTestResources("en")} designCanvasHost={{ readCanvasFrames: async () => overviewOf() }}>
        <DocumentView issue={data.issue as never} stepName="Dos" stepKey="dos" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );
    expect(await screen.findByRole("heading", { name: "Dos" })).toBeDefined();
    expect(await screen.findByRole("region", { name: designed ? "Design system" : "Request" })).toBeDefined();
    // What was designed is the document after a canvas step, and is on no other.
    expect(!!screen.queryByRole("region", { name: "Request" })).toBe(!designed);
    expect(!!screen.queryByRole("region", { name: "Design system" })).toBe(designed);
  });

  it("takes the keyboard back from the page even with no history to go back to", async () => {
    const data = fixtureData({ canvasUrl: CANVAS_URL });
    let leave: (() => void) | undefined;
    const Surface = ({ onFocusOut }: DesignCanvasSurfaceProps) => {
      useEffect(() => {
        leave = onFocusOut;
      }, [onFocusOut]);
      return null;
    };
    render(
      <FixtureWorkspace api={fixtureApi(data)} locale="en" resources={getTestResources("en")} designCanvasHost={{ Surface }}>
        <CanvasView issue={data.issue as never} stepName="Any" readOnly={false} guest={false} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );
    const button = await screen.findByRole("button", { name: "Focus canvas" });
    act(() => leave?.());
    expect(document.activeElement).toBe(button);
  });

  it("keeps the frame of a long address, and offers the whole window only where the host can give it", async () => {
    const data = fixtureData({ canvasUrl: CANVAS_URL });
    const Surface = ({ onSurfaceStateChange }: DesignCanvasSurfaceProps) => {
      useEffect(() => {
        onSurfaceStateChange?.({ url: `${CANVAS_URL}?frame=fr_1`, loading: false, canGoBack: false, canGoForward: false, error: null });
      }, [onSurfaceStateChange]);
      return null;
    };
    const onFullFrameChange = vi.fn();
    const view = (props: { fullFrame?: boolean; onFullFrameChange?: (v: boolean) => void }) => (
      <FixtureWorkspace api={fixtureApi(data)} locale="en" resources={getTestResources("en")} designCanvasHost={{ Surface }}>
        <CanvasView issue={data.issue as never} stepName="Any" readOnly={false} guest={false} onOpenSheet={() => {}} {...props} />
      </FixtureWorkspace>
    );
    render(view({}));
    expect((await screen.findByText("fr_1")).previousSibling?.textContent).toBe("canvas.example.com/c/demo_1?frame=");
    expect(screen.queryByRole("button", { name: "Use the whole window" })).toBeNull();
    cleanup();
    render(view({ fullFrame: false, onFullFrameChange }));
    fireEvent.click(await screen.findByRole("button", { name: "Use the whole window" }));
    expect(onFullFrameChange).toHaveBeenCalledWith(true);
  });

  const overviewOf = (patch: Partial<CanvasOverviewSummary> = {}) => ({
    ok: true as const,
    overview: { id: "demo_1", name: "Katalog", role: "edit", frames: [FRAME_A], frameStatuses: [], ...patch },
  });
  const showDocs = (
    options: FixtureOptions,
    host: DesignCanvasHost = { readCanvasFrames: async () => overviewOf() },
    props: { guest?: boolean; onSendMessage?: (m: string) => Promise<boolean> } = {},
    api: Record<string, (...args: never[]) => unknown> = {},
  ) => {
    const data = fixtureData({ canvasUrl: CANVAS_URL, description: `${CANVAS_URL}?frame=fr_1`, ...options });
    render(
      <FixtureWorkspace api={fixtureApi(data, api)} locale="en" resources={getTestResources("en")} designCanvasHost={host}>
        <CanvasDocumentsView issue={data.issue as never} stepName="Docs" readOnly={!!props.guest} guest={!!props.guest} onSendMessage={props.onSendMessage} onOpenSheet={() => {}} />
      </FixtureWorkspace>,
    );
    return data;
  };
  const box = (name: string | RegExp) => screen.findByRole("region", { name });

  it("does not take every frame of the canvas for the task's when it links none", async () => {
    const readCanvasFrames = vi.fn(async () => overviewOf());
    showDocs({ description: "No link here." }, { readCanvasFrames });
    expect(await screen.findByText(/No screen is linked to this task yet/)).toBeDefined();
    expect(screen.queryByText(FRAME_A.name)).toBeNull();
    expect(readCanvasFrames).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Open canvas" }).getAttribute("href")).toBe(CANVAS_URL);
  });

  it("reads the components, tokens and source files of the canvas for the screens shown", async () => {
    const old = Date.now() - 90 * 86_400_000;
    showDocs(
      { designFile: "docs/regeln.md", designPatch: "@@ -1 +1,3 @@\n # Regeln\n+- Ein Foto nimmt die ganze Spalte ein.\n+- Ein unlesbares Zeichen wird gemeldet." },
      {
        readCanvasFrames: async () =>
          overviewOf({
            frames: [{ ...FRAME_A, componentIds: ["c1", "c2"] }],
            components: [
              { id: "c1", name: "Kachel", createdAt: Date.now(), updatedAt: Date.now(), imported: false, codePath: "ui/OrderActions.tsx" },
              { id: "c2", name: "Knopf", createdAt: old, updatedAt: old, imported: true, codePath: "ui/Button.tsx" },
              { id: "c3", name: "Woanders", createdAt: old, updatedAt: old, imported: false },
            ],
            tokens: [{ name: "--ink", type: "color", updatedAt: old }, { name: "--paper", type: "color", updatedAt: Date.now() }],
          }),
      },
    );
    const system = await box("Design system");
    await waitFor(() => expect(system.textContent).toContain("KachelNew"));
    expect(system.textContent).toContain("KnopfFrom a libraryAs it was");
    expect(system.textContent).not.toContain("Woanders");
    expect(system.textContent).toContain("created: --paper.");

    const where = await box("Where it is written");
    await waitFor(() => expect(where.textContent).toContain("docs/regeln.mdModified"));
    expect(where.textContent).toContain("ui/OrderActions.tsxModified");
    expect(where.textContent).toContain("ui/Button.tsxUnchanged");

    const rules = await box("regeln.md, proposed rules");
    expect(rules.textContent).toContain("Ein Foto nimmt die ganze Spalte ein.");
    expect(rules.textContent).toContain("pull request #318");
  });

  it("says what is absent, and asks for it in the task's chat", async () => {
    const onSendMessage = vi.fn(async () => true);
    showDocs({ pull: null }, undefined, { onSendMessage });
    expect(await screen.findByText("No rule proposed yet.")).toBeDefined();
    expect(screen.getByText(/No pull request on this task yet/)).toBeDefined();
    expect(await screen.findByText("These screens use no component of the canvas.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Ask for the rules" }));
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledWith("Write the design rules this task adds in DESIGN.md, in its pull request."));
  });

  it("leads to the project when no repository is linked", async () => {
    showDocs({ repository: false, pull: null });
    expect((await screen.findAllByText("No repository is linked to this project.")).length).toBe(2);
    expect(screen.queryByText(/DESIGN\.md/)).toBeNull();
  });

  it("calls no file unchanged when the pull request could not be read", async () => {
    showDocs({}, undefined, {}, { listIssuePullRequestFiles: () => Promise.reject(new Error("down")) });
    expect((await screen.findAllByText("Could not read the files of the pull request.")).length).toBe(2);
    expect(screen.queryByText("Unchanged")).toBeNull();
  });

  it("finds the design file on a later page of a long pull request", async () => {
    showDocs({}, undefined, {}, {
      listIssuePullRequestFiles: ((_ws: string, _i: string, _p: string, { page }: { page: number }) => ({
        base_sha: "b",
        base_ref: "dev",
        head_ref: "x",
        files: page === 1 ? [{ filename: "a.ts", status: "modified" }] : [{ filename: "DESIGN.md", status: "added", patch: "@@ -0,0 +1 @@\n+One rule." }],
        ...(page === 1 ? { next_page: 2 } : {}),
      })) as never,
    });
    expect(await screen.findByText("One rule.")).toBeDefined();
    expect((await box("Where it is written")).textContent).toContain("DESIGN.mdAdded");
  });

  it("tells what the studio that follows receives, by its own name, and nothing at the end of the pipeline", async () => {
    showDocs({ verdicts: true, description: `${CANVAS_URL}?frame=fr_1\n\n${CRITERIA}` });
    const next = await box("What Deliver receives");
    await waitFor(() => expect(next.textContent).toContain("Criteria met: 2 of 4"));
    expect(next.textContent).toContain("No approved screen yet");
    await waitFor(() => expect(next.textContent).toContain("K1 · Order intake: not approved"));
    cleanup();

    const steps = [{ key: "z", name: "Z" }];
    showDocs({ steps, studios: [{ key: "s1", name: "Erster", icon: "box", color: "#123456", steps: [{ key: "y", name: "Y" }] }, { key: "s2", name: "Letzter", icon: "box", color: "#123456", steps }] });
    await box("Design system");
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole("region", { name: /receives/ })).toBeNull();
  });

  it("warns of what the next studio receives still contested, before and after it is sent", async () => {
    const dossier = ["## Vorschlag {#pitch}", "", "Ein Bild.", "", "> Objection 1 (open) **Ada**: too small"].join("\n");
    showDocs({ description: dossier });
    const before = await box("What Deliver receives");
    await waitFor(() => expect(before.textContent).toContain("Still contested"));
    expect(before.textContent).toContain("Vorschlag, Ada: too small");
    cleanup();

    const contract = { schema_version: 1, criteria: [], decided: [], links: [], not_checked: [], fields: [], contested: [{ section: "Notes", by: "Bo", text: "which size?" }] };
    showDocs({}, undefined, {}, { getIssueHandoffs: (async () => ({ came_from: [], came_out: [{ id: "l1", kind: "passed", contract }], path: [] })) as never });
    const after = await box("What Deliver receives");
    await waitFor(() => expect(after.textContent).toContain("Notes, Bo: which size?"));
  });

  it("shows a guest the screens, and neither code nor rules", async () => {
    showDocs({}, undefined, { guest: true });
    expect(await screen.findByText(FRAME_A.name)).toBeDefined();
    expect(screen.queryByRole("region", { name: "Where it is written" })).toBeNull();
    expect(screen.queryByRole("region", { name: /proposed rules/ })).toBeNull();
  });

  it("shows signed-out state in Design Documents with a way out", async () => {
    const data = fixtureData({ canvasUrl: CANVAS_URL, description: `${CANVAS_URL}?frame=fr_1` });
    const readCanvasFrames = vi.fn(async () => ({ ok: false as const, kind: "signed-out" as const }));

    render(
      <FixtureWorkspace
        api={fixtureApi(data)}
        locale="en"
        resources={getTestResources("en")}
        designCanvasHost={{ readCanvasFrames }}
      >
        <CanvasDocumentsView
          issue={data.issue as never}
          stepName="Docs"
          readOnly={false}
          guest={false}
          onOpenSheet={() => {}}
        />
      </FixtureWorkspace>,
    );

    expect(await screen.findByText("Sign in to the design canvas to see its frames.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it.each([
    [1, [{ key: "einzig", name: "Einzelschritt", view: "canvas" }]],
    [
      2,
      [
        { key: "skizze", name: "Skizze", view: "canvas" },
        { key: "fertig_step", name: "Übergabe" },
      ],
    ],
    [
      7,
      [
        { key: "etappe_1", name: "Erkundung" },
        { key: "etappe_2", name: "Entwurf", view: "canvas" },
        { key: "etappe_3", name: "Prüfung", view: "criteria" },
        { key: "etappe_4", name: "Umsetzung", view: "changes" },
        { key: "etappe_5", name: "Probe", view: "preview" },
        { key: "etappe_6", name: "Sichtung", view: "review" },
        { key: "etappe_7", name: "Freigabe", view: "release" },
      ],
    ],
  ])("works with %d steps in arbitrary order and another language without hardcoding", async (_count, steps) => {
    const canvasStep = steps.find((s) => s.view === "canvas")!;
    const data = fixtureData({
      steps,
      status: canvasStep.key,
      canvasUrl: CANVAS_URL,
      agentNames: ["Klara", "Mika"],
    });
    const { container } = render(
      <FixtureWorkspace
        api={fixtureApi(data)}
        locale="fr"
        resources={getTestResources("fr")}
        designCanvasHost={{ Surface: makeFakeSurface(selectionFor(FRAME_A)) }}
      >
        <TaskCentre
          issueId="issue-1"
          lookedAt={null}
          onLook={() => {}}
          sheet={false}
          onSheetChange={() => {}}
        />
      </FixtureWorkspace>,
    );

    await waitFor(() => expect(container.querySelector("[data-view]")?.getAttribute("data-view")).toBe("canvas"));
    expect(await screen.findByTestId("fake-canvas-surface")).toBeDefined();
  });
});
