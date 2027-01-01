// @vitest-environment jsdom
import { useState, type ReactNode, type Ref } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatKeys } from "@multica/core/chat/queries";
import { DEFAULT_RUN_VIEW_SETTINGS, useRunViewStore } from "@multica/core/chat/run-view-store";
import { issueKeys } from "@multica/core/issues/queries";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { Agent, AgentTask, TimelineEntry } from "@multica/core/types";
import type { TaskMessagePayload } from "@multica/core/types/events";
import { NavigationProvider } from "../../../navigation";
import { renderWithI18n } from "../../../test/i18n";

const api = vi.hoisted(() => ({
  previewCommentTriggers: vi.fn(),
  createComment: vi.fn(),
  cancelTask: vi.fn(),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<object>()),
  api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }),
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: Object.assign((select: (s: unknown) => unknown) => select({ user: { id: "me" } }), { getState: () => ({ user: { id: "me" } }) }) }));
vi.mock("@multica/core/workspace/hooks", () => ({
  useActorName: () => ({ getAgentName: () => "Kit", getActorName: (_type: string, id: string) => (id === "sam" ? "Sam" : "Kit") }),
}));
vi.mock("../../../common/actor-avatar", () => ({ ActorAvatar: () => <span /> }));
vi.mock("../../../platform/use-local-daemon-status", () => ({ useLocalDaemonStatus: () => ({ daemonId: "here" }) }));
vi.mock("../../../rich-content", () => ({ RichContent: ({ content }: { content: string }) => <p>{content}</p> }));
vi.mock("../chat-model-button", () => ({ ChatModelButton: () => null }));
// The rows are measured by a real browser only.
vi.mock("../chat-virtual-list", () => ({
  ChatVirtualList: ({ ref, data, footer, itemContent }: { ref: Ref<unknown>; data: { key: string }[]; footer: ReactNode; itemContent: (index: number, item: unknown) => ReactNode }) => {
    if (ref && typeof ref === "object") ref.current = { scrollToEnd: () => {}, scrollToIndex: () => {}, readingAnchor: () => undefined };
    return <div data-testid="rows">{data.map((item, index) => <div key={item.key}>{itemContent(index, item)}</div>)}{footer}</div>;
  },
}));
vi.mock("../chat-input", () => ({
  ChatInput: ({ onSend, placeholderOverride, modelControl, trailingAction, draftKeyOverride }: { onSend: (text: string, ids: undefined, commit: () => void) => void; placeholderOverride?: string; modelControl: ReactNode; trailingAction: ReactNode; draftKeyOverride: string }) => {
    const [text, setText] = useState("");
    return (
      <div>
        <textarea data-draft={draftKeyOverride} aria-label="message" placeholder={placeholderOverride} value={text} onChange={(event) => setText(event.target.value)} />
        <button type="button" onClick={() => void onSend(text, undefined, () => setText(""))}>send</button>
        {modelControl}
        {trailingAction}
      </div>
    );
  },
}));
vi.mock("../../../common/task-transcript", async (original) => ({
  ...(await original<object>()),
  AgentTranscriptDialog: ({ task, items }: { task: AgentTask; items: unknown[] }) => <div role="dialog" aria-label="table">{`${task.id} ${items.length}`}</div>,
}));

import { RunHostProvider, type RunHost } from "./run-host";
import { RunView } from "./run-view";

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const ISSUE = id(1);
const FOLDER = "/runs/shop/workdir";
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const run = (n: number, more: Partial<AgentTask> = {}) => ({
  id: id(n), agent_id: "kit", issue_id: ISSUE, runtime_id: "rt", status: "running", created_at: at(60), started_at: at(60), completed_at: null,
  supplement_capability: "task-supplement-v1", can_supplement: true, work_dir: FOLDER, error: null, ...more,
}) as AgentTask;
const messages = (rows: [type: string, minutesAgo: number, rest: object][]) =>
  rows.map(([type, minutesAgo, rest], index) => ({ task_id: "t", issue_id: ISSUE, seq: index + 1, type, created_at: at(minutesAgo), ...rest })) as TaskMessagePayload[];
const say = (minutesAgo: number, content: string): [string, number, object] => ["text", minutesAgo, { content }];
const step = (call_id: string, from: number, input: object, to?: number, tool = "Bash"): [string, number, object][] => [
  ["tool_use", from, { tool, call_id, input }],
  ...(to === undefined ? [] : [["tool_result", to, { tool, call_id, output: "ok" }] as [string, number, object]]),
];
const comment = (key: string, content: string, status: string, more: object = {}) => ({
  id: key, type: "comment", actor_type: "member", actor_id: "me", content, created_at: at(5),
  supplements: [{ task_id: id(10), agent_id: "kit", status, delivered_at: status === "delivered" ? at(4) : null }], ...more,
}) as unknown as TimelineEntry;

let qc: QueryClient;
function mount({ tasks = [run(10)], log = {}, timeline = [], host = {}, daemon = "here" }: {
  tasks?: AgentTask[]; log?: Record<string, TaskMessagePayload[]>; timeline?: TimelineEntry[]; host?: RunHost; daemon?: string;
} = {}) {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false }, mutations: { retry: false } } });
  qc.setQueryData(issueKeys.detail("ws", ISSUE), { id: ISSUE, identifier: "EX-7", title: "Cart", status: "making" });
  qc.setQueryData(issueKeys.tasks(ISSUE), tasks);
  qc.setQueryData(issueKeys.timeline(ISSUE), timeline);
  qc.setQueryData(runtimeListOptions("ws").queryKey, [{ id: "rt", runtime_mode: "local", daemon_id: daemon }] as never);
  for (const task of [...tasks, run(11)]) qc.setQueryData(chatKeys.taskMessages(task.id), log[task.id] ?? messages([say(50, `Said in ${task.id}`)]));
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/chat", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  return renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <RunHostProvider value={host}>
            <RunView wsId="ws" issueId={ISSUE} agentId="kit" agent={{ id: "kit", name: "Kit" } as Agent} />
          </RunHostProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
}
const now = () => document.querySelector<HTMLElement>("[data-slot=run-now]")!;
const send = (text: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: "message" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "send" }));
};

beforeEach(() => {
  vi.clearAllMocks();
  useRunViewStore.setState({ settings: DEFAULT_RUN_VIEW_SETTINGS });
  api.previewCommentTriggers.mockResolvedValue({ agents: [{ id: "kit" }] });
  api.createComment.mockImplementation(async (issueId: string, content: string) => ({ id: "new", issue_id: issueId, content, type: "comment", author_type: "member", author_id: "me", created_at: at(0), supplements: [] }));
  api.cancelTask.mockResolvedValue({});
});

describe("RunView", () => {
  it("AC-C4-1: opens the run at work, else the last one, and only this agent's", async () => {
    const ended = { status: "completed", completed_at: at(1) } as const;
    const others = [run(11, { ...ended, created_at: at(10) }), run(12, { ...ended, created_at: at(30) }), run(13, { agent_id: "ada" })];
    const view = mount({ tasks: [...others, run(10)] });
    expect(await screen.findByText(`Said in ${id(10)}`, { selector: "[data-testid=rows] p" })).toBeTruthy();
    view.unmount();
    mount({ tasks: others });
    expect(await screen.findByText(`Said in ${id(11)}`, { selector: "[data-testid=rows] p" })).toBeTruthy();
  });

  it("AC-C4-2, AC-C4-5: says what it does now, outside of what scrolls, and never calls a build a wait", async () => {
    const waits = [...step("a", 40, { command: "until gh run view 1; do sleep 15; done" }, 20), ...step("b", 9, { command: "bun run build" })];
    mount({ log: { [id(10)]: messages([say(41, "I wait for the **checks**."), ...waits]) } });
    await screen.findByText("Waited 20 min");
    expect(now().textContent).toBe("Working for 9 minbun run build1h 00 in all, 20 min of it waitingI wait for the checks.");
    expect(document.querySelector("[data-tab-scroll-root]")!.contains(now())).toBe(false);
  });

  it("AC-C4-4: opens the steps of a row", async () => {
    mount({ log: { [id(10)]: messages([say(41, "Go."), ...[0, 1, 2, 3, 4].flatMap((n) => step(`c${n}`, 40 - n, { command: `echo ${n}` }, 39 - n))]) } });
    const row = await screen.findByRole("button", { name: "4 steps · 4 min" });
    expect(screen.queryByText("echo 3")).toBeNull();
    expect(screen.getByTestId("rows").querySelector("code")).toHaveTextContent("echo 4");
    fireEvent.click(row);
    expect([0, 1, 2, 3].every((n) => screen.getByText(`echo ${n}`))).toBe(true);
  });

  it("keeps the active call visible, then adds its actual result under the same identity", async () => {
    const calls = Array.from({ length: 36 }, (_, i) => step(`c${i}`, 40 - i, { command: `echo ${i}` }, 39 - i)).flat();
    const log = messages([say(42, "Checking."), ...calls, ...step("active", 2, { command: "make test" }), ["thinking", 1, { content: "private reasoning" }]]);
    mount({ log: { [id(10)]: log } });
    expect(await screen.findByRole("button", { name: /^36 steps/ })).toHaveAttribute("aria-expanded", "false");
    const card = document.querySelector("[data-slot=run-activity]")!;
    expect(card).toHaveTextContent("Checking.");
    expect(card).toHaveTextContent("make test");
    expect(card.querySelector("pre")).toBeNull();
    expect(document.body).not.toHaveTextContent("private reasoning");
    const result = { ...log[2]!, seq: 76, call_id: "active", output: "passed\nTOKEN=hidden", created_at: at(0) };
    act(() => { qc.setQueryData(chatKeys.taskMessages(id(10)), [...log, result]); });
    await waitFor(() => expect(card.querySelector("pre")).toHaveTextContent("passed"));
    expect(card).not.toHaveTextContent("TOKEN=hidden");
    expect(screen.getByRole("textbox")).toHaveAttribute("data-draft", `run:${ISSUE}:kit:${id(10)}`);
  });

  it("withholds both sides of a restricted call", async () => {
    const log = messages([...step("a", 9, { command: "private command" }), ["tool_result", 5,
      { tool: "Bash", call_id: "a", output: "private output", details_hidden: true }]]);
    mount({ log: { [id(10)]: log } });
    await screen.findByTestId("rows");
    expect(document.body).not.toHaveTextContent(/private command|private output/);
  });

  it("AC-C4-6, AC-C4-7: folds the old messages, as many as the setting says, and never an error", async () => {
    useRunViewStore.setState({ settings: { ...DEFAULT_RUN_VIEW_SETTINGS, openMessages: 2 } });
    const rows = [say(50, "One."), ["error", 49, { content: "Lost the network" }], say(48, "Two."), ...step("a", 47, { command: "ls" }, 47), say(46, "Three."), ...step("b", 45, { command: "ls" }, 45), say(44, "Four.")] as [string, number, object][];
    mount({ log: { [id(10)]: messages(rows) } });
    const fold = await screen.findByRole("button", { name: /^Earlier, .*2 messages/ });
    expect(screen.getByRole("alert").textContent).toBe("Lost the network");
    expect(screen.queryByText("One.")).toBeNull();
    fireEvent.click(fold);
    expect([...screen.getByTestId("rows").querySelectorAll("p")].map((p) => p.textContent)).toEqual(["One.", "Two.", "Three.", "Four."]);
  });

  it("AC-C4-8: sends to the running agent only, and shows what it read in its place", async () => {
    api.previewCommentTriggers.mockResolvedValue({ agents: [{ id: "kit" }, { id: "ada" }] });
    mount({
      log: { [id(10)]: messages([say(10, "Before."), ...step("a", 9, { command: "ls" }, 8), say(2, "After.")]) },
      timeline: [comment("k1", "skip the docs", "delivered"), comment("k2", "tell me when done", "pending")],
    });
    await screen.findByText("Before.");
    expect(screen.queryByText(/can't read you/)).toBeNull();
    const text = screen.getByTestId("rows").textContent!;
    const places = ["Before.", "skip the docs", "After.", "tell me when done"].map((part) => text.indexOf(part));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places).not.toContain(-1);

    send("and the tests");
    await waitFor(() => expect(api.createComment).toHaveBeenCalledTimes(1));
    const [issueId, content, , , , suppressed, steered] = api.createComment.mock.calls[0]!;
    expect([issueId, content, suppressed, steered]).toEqual([ISSUE, "and the tests", ["ada"], [id(10)]]);
  });

  it("AC-C4-9: says before sending that the agent cannot read now, then posts for after the run", async () => {
    api.previewCommentTriggers.mockImplementation(async (_issue: string, content: string) => ({ agents: content.includes("mention://agent/kit") ? [{ id: "kit" }] : [] }));
    mount({ tasks: [run(10, { can_supplement: false })] });
    expect(await screen.findByText("Kit can't read you during this run: your message will be read after it")).toBeTruthy();
    send("skip the docs");
    await waitFor(() => expect(api.createComment).toHaveBeenCalledTimes(1));
    const [, content, , , , , steered] = api.createComment.mock.calls[0]!;
    expect(content).toBe("[@Kit](mention://agent/kit) skip the docs");
    expect(steered).toBeUndefined();
  });

  it("keeps the text when the message could not be sent", async () => {
    api.createComment.mockRejectedValue(new Error("down"));
    mount();
    send("skip the docs");
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.getByRole("textbox", { name: "message" })).toHaveValue("skip the docs");
  });

  it("AC-C4-10: asks once, then stops this run", async () => {
    mount();
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    open();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getAllByRole("button")[0]!);
    expect(api.cancelTask).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    open();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getAllByRole("button")[1]!);
    await waitFor(() => expect(api.cancelTask).toHaveBeenCalledTimes(1));
    expect(api.cancelTask).toHaveBeenCalledWith(ISSUE, id(10));
    act(() => qc.setQueryData(issueKeys.tasks(ISSUE), [run(10, { status: "cancelled", completed_at: at(0) })]));
    await waitFor(() => expect(now().textContent).toMatch(/^Stopped1h 00 in all/));
  });

  it("AC-C4-11: shows the result in place, and leaves a newer run to the reader", async () => {
    mount();
    await screen.findByText(/^Thinking for/);
    const list = screen.getByTestId("rows");
    const failed = run(10, { status: "failed", completed_at: at(0), error: "exit 1, token ghp_abcdefghijklmnopqrstuvwxyz0123456789" });
    act(() => qc.setQueryData(issueKeys.tasks(ISSUE), [failed, run(11, { created_at: at(0) })]));
    await waitFor(() => expect(now().textContent).toMatch(/^Failed/));
    expect(now().textContent).toContain("exit 1");
    expect(now().textContent).not.toContain("ghp_abc");
    expect(within(now()).getByRole("link", { name: "Open EX-7" })).toBeTruthy();
    expect(screen.getByTestId("rows")).toBe(list);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    expect(await screen.findByText(`Said in ${id(11)}`, { selector: "[data-testid=rows] p" })).toBeTruthy();
  });

  it("AC-C4-12: shows the images the agent opened on this computer, and none elsewhere", async () => {
    const readImage = vi.fn(async (_folder: string, path: string) => (path.startsWith(FOLDER) ? "data:image/png;base64,AA" : null));
    const log = { [id(10)]: messages([say(41, "Look."), ...step("a", 40, { file_path: `${FOLDER}/shots/cart.png` }, 39, "Read"), ...step("b", 38, { file_path: "/etc/secret.png" }, 37, "Read")]) };
    const view = mount({ log, host: { readImage } });
    expect(await screen.findByRole("button", { name: "Open cart.png" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open secret.png" })).toBeNull();
    view.unmount();
    readImage.mockClear();
    mount({ log, host: { readImage }, daemon: "elsewhere" });
    await screen.findByRole("button", { name: /^1 step/ });
    expect(readImage).not.toHaveBeenCalled();
    expect(document.querySelector("img")).toBeNull();
  });

  it("AC-C4-13: opens the table on the same run", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Details" }));
    expect(screen.getByRole("dialog", { name: "table" }).textContent).toBe(`${id(10)} 1`);
  });

  it("AC-C4-15: hides a token in the opened step and in the top line", async () => {
    const command = "curl -H 'Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789' example.com";
    mount({ log: { [id(10)]: messages([say(41, "Call."), ...step("a", 40, { command })]) } });
    expect(screen.queryByRole("button", { name: /^1 step/ })).toBeNull();
    expect(now().textContent).toContain("curl");
    expect(document.querySelector("[data-slot=run-activity] pre")).toBeNull();
    expect(screen.getByTestId("rows").textContent).toContain("curl");
    expect(document.body.innerHTML).not.toContain("ghp_abc");
  });

  it("says when the card has no run", async () => {
    mount({ tasks: [] });
    expect(await screen.findByText("No run on this task yet")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "message" })).toBeNull();
  });
});
