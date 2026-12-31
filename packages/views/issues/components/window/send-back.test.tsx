import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSendBackStore } from "@multica/core/panel";
import type { Issue } from "@multica/core/types";
import { I18nProvider } from "@multica/core/i18n/react";
import enCommon from "../../../locales/en/common.json";
import enTasks from "../../../locales/en/tasks.json";
import { SendBackDialog } from "./send-back";

const api = vi.hoisted(() => ({
  createComment: vi.fn(async (..._args: unknown[]) => ({})),
  updateIssue: vi.fn(async (..._args: unknown[]) => ({})),
  // Who the comment would wake: the step's agent, and the one holding the task.
  previewCommentTriggers: vi.fn(async () => ({ agents: [{ id: "kit" }, { id: "quinn" }] })),
  previewIssueTrigger: vi.fn(async () => ({ triggers: [{ issue_id: "i1", agent_id: "kit" }], total_count: 1 })),
}));
vi.mock("@multica/core/api", () => ({ api }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: (_: string, id: string) => id }) }));
vi.mock("../../utils/status-label", () => ({ useStatusLabel: () => (status: string) => status }));
vi.mock("../task-flow", () => ({
  laneOf: () => null,
  useTaskWorkflow: () => ({
    steps: [
      { status_key: "spec", handler: { type: "none" }, instructions: "" },
      { status_key: "code", handler: { type: "agent", id: "kit" }, instructions: "" },
      { status_key: "review", handler: { type: "agent", id: "quinn" }, instructions: "" },
    ],
  }),
}));

const issue = { id: "i1", status: "review", assignee_type: "agent", assignee_id: "quinn" } as Issue;
function ask(status: string) {
  render(
    <I18nProvider locale="en" resources={{ en: { common: enCommon, tasks: enTasks } }}>
      <QueryClientProvider client={new QueryClient()}>
        <SendBackDialog issue={issue} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  act(() => useSendBackStore.getState().ask("i1", status as Issue["status"]));
}

const send = () => fireEvent.click(screen.getByRole("button", { name: enTasks.task.send_back }));
const write = (text: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });

const moved = (status: string) => waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith("i1", { status }));
/** What a comment was posted with: its words, who it must not wake, its key. */
const posted = (call = 0) => {
  const [, content, , , , quiet, , key] = api.createComment.mock.calls[call]!;
  return { content, quiet, key };
};

describe("sending a task back", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSendBackStore.setState({ target: null, drafts: {} });
  });

  it("keeps the reason as a comment that wakes nobody, then moves the task", async () => {
    ask("code");
    expect(await screen.findByText(enTasks.task.send_back_runs.replace("{{name}}", "kit"))).toBeInTheDocument();
    write("The button stays grey.");
    send();
    await moved("code");
    expect(posted()).toMatchObject({ content: "[@kit](mention://agent/kit) The button stays grey.", quiet: ["kit", "quinn"] });
    expect(api.createComment.mock.invocationCallOrder[0]).toBeLessThan(api.updateIssue.mock.invocationCallOrder[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says that no run starts, and still starts none with the comment", async () => {
    api.previewIssueTrigger.mockResolvedValueOnce({ triggers: [], total_count: 0 });
    ask("spec");
    expect(await screen.findByText(enTasks.task.send_back_quiet)).toBeInTheDocument();
    write("Say what is out of scope.");
    send();
    await moved("spec");
    expect(posted()).toMatchObject({ content: "[@quinn](mention://agent/quinn) Say what is out of scope.", quiet: ["kit", "quinn"] });
  });

  it("moves the task without a comment when there is no reason", async () => {
    ask("code");
    send();
    await moved("code");
    expect(api.createComment).not.toHaveBeenCalled();
  });

  it("keeps the reason and leaves the task where it is when the comment does not go", async () => {
    api.createComment.mockRejectedValueOnce(new Error("offline"));
    ask("code");
    write("Try again.");
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(enTasks.task.send_back_failed);
    expect(screen.getByRole("textbox")).toHaveValue("Try again.");
    expect(api.updateIssue).not.toHaveBeenCalled();
  });

  it("posts nothing when who the comment would wake cannot be read", async () => {
    api.previewCommentTriggers.mockRejectedValueOnce(new Error("offline"));
    ask("code");
    write("Try again.");
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(enTasks.task.send_back_failed);
    expect(api.createComment).not.toHaveBeenCalled();
    expect(api.updateIssue).not.toHaveBeenCalled();
  });

  it("sends the same comment again after a failed move, under the same key", async () => {
    api.updateIssue.mockRejectedValueOnce(new Error("offline"));
    ask("code");
    write("Try again.");
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(enTasks.task.send_back_not_moved);
    send();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posted(1).key).toBe(posted(0).key);
    expect(posted(1).content).toBe(posted(0).content);
    expect(api.updateIssue).toHaveBeenCalledTimes(2);
  });

  it("still has the reason after the question is closed, until it is sent", async () => {
    ask("code");
    write("The button stays grey.");
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => useSendBackStore.getState().ask("i1", "code" as Issue["status"]));
    expect(await screen.findByRole("textbox")).toHaveValue("The button stays grey.");
    send();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => useSendBackStore.getState().ask("i1", "code" as Issue["status"]));
    expect(await screen.findByRole("textbox")).toHaveValue("");
  });

  it("posts the comment once when the move failed and the question was closed in between", async () => {
    api.updateIssue.mockRejectedValueOnce(new Error("offline"));
    ask("code");
    write("Try again.");
    send();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: enCommon.cancel }));
    act(() => useSendBackStore.getState().ask("i1", "code" as Issue["status"]));
    await screen.findByRole("textbox");
    send();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posted(1).key).toBe(posted(0).key);
  });

  it("takes another key when the words change", async () => {
    api.updateIssue.mockRejectedValueOnce(new Error("offline"));
    ask("code");
    write("First words.");
    send();
    await screen.findByRole("alert");
    write("Other words.");
    send();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posted(1).key).not.toBe(posted(0).key);
  });
});
