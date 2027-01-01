// @vitest-environment jsdom
import { useEffect } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasFrameSummary, CanvasSelectionSnapshot } from "@multica/core/design-canvas";
import { getTestResources } from "../../test/i18n";
import type { DesignCanvasHost, DesignCanvasSurfaceProps } from "../../platform";
import { CanvasDocumentsView } from "./canvas-docs-view";
import { useTaskCanvasLiveContext, useTaskCanvasLiveStore } from "./canvas-live-context-store";
import { CanvasView } from "./canvas-view";
import { FixtureWorkspace } from "./fixture-workspace";
import { fixtureApi, fixtureData, type FixtureOptions } from "./fixtures";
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
      canvasUrl: "http://canvas.example.com/c/insecure_1",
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

    expect(approveFrame).toHaveBeenCalledTimes(1);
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
    expect(updateIssue).toHaveBeenCalledWith("issue-1", { status: "handoff" });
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
    expect(screen.getByText("Deliverables")).toBeDefined();
    await waitFor(() => expect(screen.getByAltText("K1 · Order intake")).toBeDefined());
  });

  it("shows signed-out state in Design Documents with a way out", async () => {
    const data = fixtureData({ canvasUrl: CANVAS_URL });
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
