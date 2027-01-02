import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { issueStatusKeys } from "@multica/core/issue-statuses";
import type { ProjectStudio } from "@multica/core/types";
import { usePlaceStore } from "@multica/core/window";
import { StudioBeats } from "./studio-beats";
import { mountInWorkspace } from "../../test/studio-mount";
import { useProjectStudios } from "./use-studios";

const api = vi.hoisted(() => ({ getBaseUrl: () => "", getProjectPipeline: vi.fn() }));
const beat = vi.hoisted(() => vi.fn());
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/window", async (original) => ({ ...(await original<object>()), beatPlace: beat }));

beforeEach(() => {
  vi.clearAllMocks();
  usePlaceStore.setState({ phase: "off" });
});

const studio = (step_key: string, total: number, name = ""): ProjectStudio => ({
  step_key, name, icon: "", color: "", workflow_id: `wf-${step_key}`, workflow_name: `Flow ${step_key}`, by_state: {}, total,
});
const pipeline = (...studios: ProjectStudio[]) => ({ pipeline_workflow_id: "p", studios, supported: true });
const statuses = (qc: import("@tanstack/react-query").QueryClient) =>
  qc.setQueryData(issueStatusKeys.list("ws"), {
    statuses: [{ id: "shape", key: "shape", name: "Shape", category: "started", color: "#ff0000", icon: "", archived_at: null }],
    categories: ["started"],
    total: 1,
  } as never);

let choose: (projectId: string | null) => void = () => {};
function Shown() {
  const [projectId, setProjectId] = useState<string | null>("a");
  choose = setProjectId;
  const shown = useProjectStudios("ws", projectId);
  return <p>{shown ? `${shown.projectId}: ${shown.studios.map((s) => `${s.label} ${s.known}`).join(", ")}` : "none"}</p>;
}

describe("useProjectStudios", () => {
  it("names studios from the catalog, falls back for unknown ones, and keeps the former while loading", async () => {
    let answer: (value: unknown) => void = () => {};
    api.getProjectPipeline.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    mountInWorkspace(<Shown />, (qc) => {
      statuses(qc);
      qc.setQueryData(projectPipelineOptions("ws", "a").queryKey, pipeline(studio("shape", 1), studio("gone", 0, "Old name")));
    });
    expect(screen.getByText("a: Shape true, Old name false")).toBeInTheDocument();
    // The other project's pipeline is on its way: what is there does not jump.
    act(() => choose("b"));
    expect(screen.getByText("a: Shape true, Old name false")).toBeInTheDocument();
    act(() => answer(pipeline(studio("unnamed", 0))));
    await waitFor(() => expect(screen.getByText("b: Flow unnamed false")).toBeInTheDocument());
    act(() => choose(null));
    expect(screen.getByText("none")).toBeInTheDocument();
  });

  it("counts the open tasks, and all of them for a server that does not say which are", () => {
    const Counts = () => <p>{useProjectStudios("ws", "a")?.studios.map((s) => s.total).join("/")}</p>;
    mountInWorkspace(<Counts />, (qc) => {
      statuses(qc);
      qc.setQueryData(projectPipelineOptions("ws", "a").queryKey, pipeline({ ...studio("shape", 9), open: 2 }, studio("gone", 4)));
    });
    expect(screen.getByText("2/4")).toBeInTheDocument();
  });

  it("shows nothing without a pipeline or without the endpoint", async () => {
    api.getProjectPipeline.mockRejectedValue(Object.assign(new Error("gone"), { status: 404 }));
    mountInWorkspace(<Shown />, (qc) => {
      statuses(qc);
      qc.setQueryData(projectPipelineOptions("ws", "a").queryKey, pipeline());
    });
    expect(screen.getByText("none")).toBeInTheDocument();
    act(() => choose("b"));
    await waitFor(() => expect(api.getProjectPipeline).toHaveBeenCalled());
    expect(screen.getByText("none")).toBeInTheDocument();
  });
});

describe("studio beats", () => {
  it("sends the color of the studio left, then that of the one entered, and only for a move", async () => {
    vi.useFakeTimers();
    try {
      const { qc } = mountInWorkspace(<StudioBeats wsId="ws" projectId="a" />, (client) => {
        statuses(client);
        client.setQueryData(projectPipelineOptions("ws", "a").queryKey, pipeline(studio("shape", 2), studio("ship", 0)));
      });
      const set = async (...studios: ProjectStudio[]) =>
        act(async () => {
          qc.setQueryData(projectPipelineOptions("ws", "a").queryKey, pipeline(...studios));
          await vi.advanceTimersByTimeAsync(1_000);
        });
      // A new task is no move.
      await set(studio("shape", 3), studio("ship", 0));
      expect(beat).not.toHaveBeenCalled();
      await set(studio("shape", 2), studio("ship", 1));
      expect(beat.mock.calls.map(([b]) => b.lane)).toEqual(["shape", "ship"]);
      expect(beat.mock.calls[0]![0].hue).toBeCloseTo(29.2, 0);
      expect(beat.mock.calls[1]![0].hue).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
