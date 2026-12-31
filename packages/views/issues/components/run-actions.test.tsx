import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTask } from "@multica/core/types";
import { I18nProvider } from "@multica/core/i18n/react";
import enCommon from "../../locales/en/common.json";
import enIssues from "../../locales/en/issues.json";
import { canRestartRun, RunActions } from "./run-actions";

const state = vi.hoisted(() => ({
  host: null as null | { open: ReturnType<typeof vi.fn> },
  push: vi.fn(),
  cancelTask: vi.fn(async () => ({})),
}));
vi.mock("@multica/core/api", () => ({
  api: { cancelTask: state.cancelTask, rerunIssue: vi.fn(async () => ({})) },
  dispatchReasonCode: () => null,
}));
vi.mock("@multica/core/paths", () => ({
  useWorkspaceSlug: () => "acme",
  useCurrentWorkspace: () => ({ id: "ws" }),
  paths: { workspace: () => ({ chatRun: (issue: string, agent: string) => `/acme/chat?run=${issue}&by=${agent}` }) },
}));
vi.mock("@multica/core/runtimes", () => ({
  runtimeListOptions: () => ({
    queryKey: ["runtimes"],
    queryFn: async () => [{ id: "r1", runtime_mode: "local", daemon_id: "here" }],
  }),
}));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getAgentName: () => "Walt" }) }));
vi.mock("../../platform/use-local-daemon-status", () => ({ useLocalDaemonStatus: () => ({ daemonId: "here" }) }));
vi.mock("../../navigation", () => ({ useOptionalNavigation: () => ({ push: state.push }) }));
vi.mock("../../window", () => ({ useWindowHost: () => state.host }));

const run = (patch: Partial<AgentTask> = {}) =>
  ({ id: "t1", issue_id: "i1", agent_id: "a1", runtime_id: "r1", status: "running", work_dir: "/w", ...patch }) as AgentTask;

function show(task: AgentTask) {
  return render(
    <I18nProvider locale="en" resources={{ en: { common: enCommon, issues: enIssues } }}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RunActions task={task} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const button = (name: string) => screen.queryByRole("button", { name });

describe("what can be done to one run", () => {
  beforeEach(() => {
    state.host = { open: vi.fn() };
    state.push.mockClear();
    state.cancelTask.mockClear();
  });

  it("opens a terminal in the folder of a run on this computer", async () => {
    show(run());
    await waitFor(() => {
      fireEvent.click(button(enIssues.execution_log.open_terminal)!);
      expect(state.host!.open).toHaveBeenCalledWith({ kind: "new-terminal", targetId: "local", cwd: "/w", title: "Walt" }, { beside: true });
    });
  });

  it("opens the live view of a run that is elsewhere", () => {
    show(run({ runtime_id: "far" }));
    fireEvent.click(button(enIssues.execution_log.open_terminal)!);
    expect(state.push).toHaveBeenCalledWith("/acme/chat?run=i1&by=a1");
    expect(state.host!.open).not.toHaveBeenCalled();
  });

  it("offers no terminal outside the window, and still stops the run after asking", async () => {
    state.host = null;
    show(run());
    expect(button(enIssues.execution_log.open_terminal)).toBeNull();
    fireEvent.click(button(enIssues.inline_run.stop)!);
    expect(state.cancelTask).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: enIssues.terminate_dialog.confirm }));
    expect(state.cancelTask).toHaveBeenCalledWith("i1", "t1");
  });

  it("restarts a run that ended, however it ended", () => {
    for (const status of ["completed", "failed", "cancelled"] as const) expect(canRestartRun(run({ status }))).toBe(true);
    expect(canRestartRun(run())).toBe(false);
    expect(canRestartRun(run({ status: "failed", reassigned_to_task_id: "t2" }))).toBe(false);
    show(run({ status: "completed" }));
    expect(button(enIssues.execution_log.retry_task_aria)).not.toBeNull();
    expect(button(enIssues.inline_run.stop)).toBeNull();
  });
});
