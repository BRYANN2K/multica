// @vitest-environment jsdom
import { forwardRef, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { issueKeys } from "@multica/core/issues/queries";
import { useCommentDraftStore } from "@multica/core/issues/stores";
import { usePendingCommentsStore } from "@multica/core/issues/stores/pending-comments-store";
import { useResolvedExpandStore } from "@multica/core/issues/stores/resolved-expand-store";
import { getTestResources } from "../test/i18n";

// The rows are measured by a real browser only.
vi.mock("../chat/components/chat-virtual-list", () => ({
  ChatVirtualList: ({ ref, data, header, footer, itemContent }: { ref: Ref<unknown>; data: { key: string }[]; header?: ReactNode; footer: ReactNode; itemContent: (index: number, item: unknown) => ReactNode }) => {
    useImperativeHandle(ref, () => ({ scrollToEnd: () => {}, scrollToIndex: () => {}, readingAnchor: () => undefined }));
    return <div>{header}{data.map((item, index) => <div key={item.key}>{itemContent(index, item)}</div>)}{footer}</div>;
  },
}));
// A light is drawn on a canvas, which jsdom does not have.
vi.mock("../common/actor-avatar", () => ({ ActorAvatar: () => <span />, AgentStatusDot: () => null }));
vi.mock("../rich-content", () => ({ RichContent: ({ content }: { content: string }) => <p>{content}</p> }));
vi.mock("../editor", async () => ({
  ...(await vi.importActual<object>("../editor/use-lazy-editor")),
  ...(await vi.importActual<object>("../editor/use-upload-gate")),
  ...(await vi.importActual<object>("../editor/use-composer-submit")),
  ImageThumbnailsProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useEditorUpload: () => ({ uploadWithToast: vi.fn(), upload: vi.fn(), uploading: false }),
  useFileDropZone: () => ({ isDragOver: false, dropZoneProps: {} }),
  useDownloadAttachment: () => vi.fn(),
  useAttachmentPreview: () => ({ open: vi.fn(), tryOpen: () => false, modal: null }),
  FileDropOverlay: () => null,
  Attachment: ({ attachment }: { attachment: { attachment: { filename: string } } }) => <span>{attachment.attachment.filename}</span>,
  AttachmentDownloadProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  ReadonlyContent: ({ content }: { content: string }) => <p>{content}</p>,
  ContentEditor: forwardRef(function MockEditor(
    { value, defaultValue, placeholder, onUpdate, onSubmit, onReady }: { value?: string; defaultValue?: string; placeholder?: string; onUpdate?: (md: string) => void; onSubmit?: () => void; onReady?: () => void },
    ref: Ref<unknown>,
  ) {
    const [text, setText] = useState(value ?? defaultValue ?? "");
    const current = useRef(text);
    const ready = useRef(false);
    const set = (next: string) => {
      current.current = next;
      setText(next);
    };
    useImperativeHandle(ref, () => ({
      getMarkdown: () => current.current,
      clearContent: () => set(""),
      adoptContent: set,
      flushPendingUpdate: () => null,
      hasActiveUploads: () => false,
      focus: () => {},
      blur: () => {},
      insertText: () => true,
      uploadFile: () => {},
    }));
    if (!ready.current) {
      ready.current = true;
      queueMicrotask(() => onReady?.());
    }
    return (
      <textarea
        aria-label={placeholder}
        value={text}
        onChange={(event) => {
          set(event.target.value);
          onUpdate?.(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onSubmit?.();
          }
        }}
      />
    );
  }),
}));

import { asking, createHarness, IDS, review, RUNS, working, agent, comment, at, member, type Scenario } from "./harness/harness";
import { TaskChat, type TaskChatProps } from "./index";

const resources = getTestResources();

function show(scenario: Scenario, props: Partial<TaskChatProps> = {}, prepare?: (harness: ReturnType<typeof createHarness>) => void) {
  const harness = createHarness(scenario);
  prepare?.(harness);
  const view = render(
    <harness.Providers locale="en" resources={resources}>
      <TaskChat issueId={scenario.issue.id} {...props} />
    </harness.Providers>,
  );
  const sent = () => harness.fake.calls.filter((call) => call.name === "createComment").map((call) => ({
    content: call.args[1] as string,
    parentId: call.args[3] as string | undefined,
    steer: call.args[6] as string[] | undefined,
    key: call.args[7] as string,
  }));
  return { ...view, ...harness, sent };
}

async function write(text: string) {
  const user = userEvent.setup();
  const shell = await screen.findByTestId("comment-composer-shell").catch(() => null);
  if (shell) await user.click(shell);
  const box = await waitFor(() => within(document.querySelector<HTMLElement>("[data-slot=task-chat-composer]")!).getByRole("textbox"));
  await user.type(box, text);
  return { user, box };
}

const header = () => document.querySelector<HTMLElement>("[data-state]")!;
const decision = () => document.querySelector<HTMLElement>("[data-slot=task-chat-decision]");
const question = () => document.querySelector<HTMLElement>("[data-slot=task-chat-question]");
const follows = (first: Node, then: Node) => !!(first.compareDocumentPosition(then) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  useCommentDraftStore.setState({ drafts: {} });
  usePendingCommentsStore.setState({ byIssue: {} });
  useResolvedExpandStore.setState({ expandedByIssue: {} });
});

describe("the thread", () => {
  it("folds finished steps to one line and reads the current one in order, its live run last", async () => {
    const scenario = working();
    scenario.timeline.push(comment("c-late", { type: "member", id: IDS.me }, "Keep the desk too.", at(20)));
    const onStepSelect = vi.fn();
    show(scenario, { onStepSelect });

    const contract = await screen.findByRole("button", { name: "Step Contract, held by Atlas, 4 min" });
    const reviewed = screen.getByRole("button", { name: "Step Contract review, held by you" });
    const current = screen.getByRole("button", { name: "Implement" });
    const message = await screen.findByText("Keep the desk too.");
    const live = await screen.findByRole("region", { name: "Nova, run" });
    expect(follows(contract, reviewed) && follows(reviewed, current) && follows(current, message) && follows(message, live)).toBe(true);
    // Nothing of a finished step shows until it is opened.
    expect(screen.queryByText(/The contract is ready/)).toBeNull();
    expect(screen.queryByText(/Todo/)).toBeNull();
    await within(live).findByText(/reminder\.go/);
    expect(within(live).getByText("in progress")).toBeInTheDocument();

    fireEvent.click(contract);
    expect(contract).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/The contract is ready/)).toBeInTheDocument();
    expect(onStepSelect).toHaveBeenLastCalledWith(expect.objectContaining({ statusKey: "contract", current: false }));
    fireEvent.click(current);
    expect(onStepSelect).toHaveBeenLastCalledWith(expect.objectContaining({ statusKey: "implement", current: true }));
  });

  it("names the region, the header's state and each message for a screen reader", async () => {
    show(review());
    expect(await screen.findByRole("region", { name: "Conversation of Remind a reader before a hold expires" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: /^Message from Atlas, / })).toBeInTheDocument();
    expect(header()).toHaveTextContent("waiting for your decision");
    expect(screen.getByRole("button", { name: "Find in this task" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the task page" })).toHaveAttribute("href", "/demo/issues/DEM-7");
  });

  it("does not say that the reader waits for the reader where no agent was ever heard", async () => {
    const scenario = review();
    scenario.timeline = scenario.timeline.filter((entry) => entry.actor_type !== "agent");
    scenario.tasks = [];
    show(scenario);
    await waitFor(() => expect(header()).toHaveTextContent(/^Your decision is awaited$/));
  });

  it("opens the step of a linked comment and marks it", async () => {
    show(review(), { highlightCommentId: "c-contract" });
    const message = await screen.findByText(/The contract is ready/, {}, { timeout: 3000 });
    expect(message.closest("[data-comment-highlighted=true]")).not.toBeNull();
  });

  it("keeps a step open when it ends while the reader is above", async () => {
    const scenario = working();
    const view = show(scenario);
    await screen.findByRole("region", { name: "Nova, run" });
    const scroller = document.querySelector<HTMLElement>("[data-tab-scroll-root]")!;
    let top = 600;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, get: () => 1000 },
      clientHeight: { configurable: true, get: () => 400 },
      scrollTop: { configurable: true, get: () => top, set: (value) => { top = value; } },
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    fireEvent.scroll(scroller);
    fireEvent.wheel(scroller, { deltaY: -300 });
    top = 100;
    fireEvent.scroll(scroller);

    await act(async () => {
      view.client.setQueryData(issueKeys.detail(IDS.workspace, IDS.issue), { ...scenario.issue, status: "smoke_test", assignee_id: IDS.vector });
      view.bus.emit("activity:created", {
        issue_id: IDS.issue,
        entry: { type: "activity", id: "act-next", actor_type: "agent", actor_id: IDS.nova, action: "status_changed", details: { from: "implement", to: "smoke_test" }, created_at: at(30) },
      });
    });
    expect(await screen.findByRole("button", { name: /^Step Implement, held by Nova/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "Nova, run" })).toBeInTheDocument();
    expect(top).toBe(100);
  });
});

describe("the keyboard", () => {
  it("opens a finished step from its line and searches through folded ones", async () => {
    show(review());
    const line = await screen.findByRole("button", { name: /^Step Implement, held by Nova/ });
    line.focus();
    await userEvent.keyboard("{Enter}");
    expect(line).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard(" ");
    expect(line).toHaveAttribute("aria-expanded", "false");

    // The shortcut only answers for a list on screen, which jsdom has no layout to say.
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    await userEvent.keyboard("{Meta>}f{/Meta}");
    await userEvent.type(await screen.findByPlaceholderText("Find in this task"), "names the book");
    expect(await screen.findByText(/The reminder names the book/)).toBeInTheDocument();
    expect(line).toHaveAttribute("aria-expanded", "true");
  });
});

describe("writing", () => {
  it("gives a message written during a run to that run, once, with the context line", async () => {
    const { sent } = show(working(), { liveContext: { key: "k", label: "Hold card", detail: "Frame", href: "https://design.example.com/c/a?frame=f1" } });
    await screen.findByRole("region", { name: "Nova, run" });
    expect(screen.getByText("Hold card")).toBeInTheDocument();
    const { user, box } = await write("Add the desk too");
    await screen.findByText(/Add to current run/);
    await user.type(box, "{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({
      content: "[Hold card](https://design.example.com/c/a?frame=f1) Frame\n\nAdd the desk too",
      steer: [RUNS.implement],
      parentId: undefined,
    });
  });

  it("names the last agent who worked when a person holds the step, unless the message names someone", async () => {
    const { sent } = show(review());
    await screen.findByRole("article", { name: /^Message from Atlas/ });
    const { user, box } = await write("Why nine o'clock?");
    expect(box).toHaveAccessibleName("Write to Atlas");
    await user.type(box, "{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.content).toBe(`[@Atlas](mention://agent/${IDS.atlas}) Why nine o'clock?`);

    await user.type(box, `[[@Vector](mention://agent/${IDS.vector}) try it{Enter}`);
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]!.content).toBe(`[@Vector](mention://agent/${IDS.vector}) try it`);
  });

  it("says when that agent is gone, and wakes nobody in its place", async () => {
    const scenario = review();
    scenario.agents = [agent(IDS.atlas, "Atlas", { archived_at: at(1) }), agent(IDS.nova, "Nova"), agent(IDS.vector, "Vector")];
    const { sent } = show(scenario);
    expect(await screen.findByText("Atlas can no longer run. Your message stays on the task and wakes nobody.")).toBeInTheDocument();
    const { user, box } = await write("Noted");
    expect(box).toHaveAccessibleName("Comment on the task");
    await user.type(box, "{Enter}");
    await waitFor(() => expect(sent().map((message) => message.content)).toEqual(["Noted"]));
  });

  it("keeps a refused message in the thread, to send again under the same key", async () => {
    const view = show(working());
    const accept = view.fake.answers.createComment!;
    view.fake.answers.createComment = () => { throw new Error("refused by the server"); };
    await screen.findByRole("region", { name: "Nova, run" });
    const { user, box } = await write("Add the desk too");
    await user.type(box, "{Enter}");
    const failed = await screen.findByTestId("pending-comment-failed");
    expect(failed).toHaveAttribute("role", "alert");
    view.fake.answers.createComment = accept;
    await user.click(within(failed).getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(view.sent()).toHaveLength(2));
    expect(view.sent()[1]!.key).toBe(view.sent()[0]!.key);
  });

  it("keeps the task's draft and shares it with the task page", async () => {
    const first = show(working());
    await screen.findByRole("region", { name: "Nova, run" });
    await write("Half a thought");
    await waitFor(() => expect(useCommentDraftStore.getState().getDraft(`new:${IDS.issue}`)).toBe("Half a thought"));
    first.unmount();
    show(working());
    expect(await screen.findByDisplayValue("Half a thought")).toBeInTheDocument();
  });

  it("sends the words its step suggests, into the run in course, and suggests none without them", async () => {
    const scenario = working();
    const first = show(scenario);
    await screen.findByRole("button", { name: "Implement" });
    expect(screen.queryByRole("group", { name: "Quick replies" })).toBeNull();
    first.unmount();
    const replies = ["Where are you?", "Show me the preview"];
    scenario.workflow = { ...scenario.workflow, steps: scenario.workflow.steps.map((step) => (step.status_key === scenario.issue.status ? { ...step, replies } : step)) };
    const { sent } = show(scenario);
    const group = await screen.findByRole("group", { name: "Quick replies" });
    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(expect.arrayContaining(replies));
    const say = within(group).getByRole("button", { name: replies[0] });
    act(() => {
      say.click();
      say.click();
    });
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ content: replies[0], steer: [expect.any(String)] });
  });

  it("replies to one message from the keyboard's own button and leaves with Escape", async () => {
    const { sent } = show(review());
    const message = await screen.findByRole("article", { name: /^Message from Atlas/ });
    const reply = within(message).getByRole("button", { name: "Reply" });
    reply.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("Replying to Atlas")).toBeInTheDocument();
    const { user, box } = await write("And why?");
    await user.type(box, "{Escape}");
    expect(screen.queryByText("Replying to Atlas")).toBeNull();
    // The half-written reply waits under its thread.
    await user.click(await screen.findByRole("button", { name: "Resume your reply" }));
    await user.type(await screen.findByDisplayValue("And why?"), "{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ content: "And why?", parentId: "c-review" });
  });
});

describe("decisions", () => {
  it("asks the person who holds the step, and drops the card once it is taken elsewhere", async () => {
    const view = show(review());
    await waitFor(() => expect(decision()).not.toBeNull());
    expect(within(decision()!).getByRole("button", { name: "Send back to Implement" })).toBeInTheDocument();
    expect(within(decision()!).getByRole("button", { name: /Move to Done/ })).toBeInTheDocument();
    await act(async () => {
      view.client.setQueryData(issueKeys.detail(IDS.workspace, IDS.issue), { ...view.scenario.issue, status: "done", status_category: "done" });
    });
    await waitFor(() => expect(decision()).toBeNull());
  });

  it("settles nothing while a passed step is read, and everything again after", async () => {
    const view = show(review());
    await waitFor(() => expect(decision()).not.toBeNull());
    const at = (lookedStepKey: string | null) =>
      view.rerender(
        <view.Providers locale="en" resources={resources}>
          <TaskChat issueId={view.scenario.issue.id} lookedStepKey={lookedStepKey} />
        </view.Providers>,
      );
    at("in_progress");
    expect(decision()).toBeNull();
    at(null);
    expect(decision()).not.toBeNull();
  });

  it("moves the task through the usual write", async () => {
    const view = show(review());
    await waitFor(() => expect(decision()).not.toBeNull());
    await userEvent.click(within(decision()!).getByRole("button", { name: /Move to Done/ }));
    await waitFor(() => expect(view.fake.calls.find((call) => call.name === "updateIssue")?.args[1]).toMatchObject({ status: "done" }));
  });

  it("gives another member no card, and says whom the step waits for", async () => {
    const scenario = review();
    scenario.issue = { ...scenario.issue, assignee_id: IDS.other };
    scenario.workflow = { ...scenario.workflow, steps: scenario.workflow.steps.map((step) => (step.status_key === "code_review" ? { ...step, handler: { type: "member", id: IDS.other } } : step)) };
    scenario.timeline.push(comment("c-sam", { type: "member", id: IDS.other }, "I am reading it.", at(55)));
    show(scenario);
    const message = await screen.findByRole("article", { name: /^Message from Sam/ });
    expect(message).toHaveTextContent("Sam");
    await waitFor(() => expect(header()).toHaveTextContent("waiting for Sam"));
    expect(decision()).toBeNull();
  });

  it("does not say that the agent holds a step a person holds, even while it works", async () => {
    const scenario = review();
    scenario.tasks.push({ ...scenario.tasks.at(-1)!, id: RUNS.question, status: "running", completed_at: null, started_at: at(54), created_at: at(54) });
    show(scenario);
    await waitFor(() => expect(header()).toHaveTextContent(/^working$/));
  });

  it("shows an open question once, at the end, until it is answered elsewhere", async () => {
    const view = show(asking());
    await waitFor(() => expect(question()).not.toBeNull());
    expect(screen.getAllByTestId("agent-question-card")).toHaveLength(1);
    expect(header()).toHaveTextContent("waiting for your answer");
    const asked = view.scenario.timeline.find((entry) => entry.id === "c-question")!;
    await act(async () => {
      view.bus.emit("comment:updated", {
        comment: { ...asked, issue_id: IDS.issue, author_type: "agent", author_id: IDS.atlas, type: "comment", revision: 2, question_answered_at: at(9) },
      });
    });
    await waitFor(() => expect(question()).toBeNull());
    expect(screen.getByTestId("agent-question-answered")).toBeInTheDocument();
  });
});

describe("a guest", () => {
  it("reads and comments, sees no runs and is offered no action", async () => {
    const scenario = review();
    scenario.members = [member(IDS.me, "Robin", "guest"), member(IDS.other, "Sam", "owner")];
    const view = show(scenario);
    await screen.findByRole("article", { name: /^Message from Atlas/ });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Where are you?" })).toBeNull());
    expect(decision()).toBeNull();
    expect(screen.queryByRole("region", { name: "Atlas, run" })).toBeNull();
    const { user, box } = await write("Looks good");
    expect(box).toHaveAccessibleName("Reply... you can @ members");
    await user.type(box, "{Enter}");
    await waitFor(() => expect(view.sent().map((message) => message.content)).toEqual(["Looks good"]));
  });
});

describe("comment actions", () => {
  it("offers the task page's menu, with edit and delete on one's own message only", async () => {
    const scenario = review();
    scenario.members = [member(IDS.me, "Robin", "member"), member(IDS.other, "Sam")];
    scenario.timeline.push(comment("c-mine", { type: "member", id: IDS.me }, "Mine.", at(55)));
    const view = show(scenario);
    const items = async (name: RegExp) => {
      const message = await screen.findByRole("article", { name });
      await userEvent.click(within(message).getByRole("button", { name: "Comment actions" }));
      const menu = await screen.findByRole("menu");
      const labels = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      return labels;
    };
    const theirs = await items(/^Message from Atlas/);
    expect(theirs).toEqual(expect.arrayContaining(["Reply", "Pin to top", "Copy link"]));
    expect(theirs).not.toContain("Edit");
    expect(theirs).not.toContain("Delete");
    const mine = await items(/^Message from you/);
    expect(mine).toEqual(expect.arrayContaining(["Edit", "Delete"]));
    view.unmount();
  });

  it("folds a resolved thread and opens it again", async () => {
    const scenario = review();
    scenario.timeline.push(
      comment("c-root", { type: "member", id: IDS.me }, "A settled point.", at(55), { resolved_at: at(57), resolved_by_type: "member", resolved_by_id: IDS.me }),
      comment("c-child", { type: "member", id: IDS.other }, "Agreed then.", at(56), { parent_id: "c-root" }),
    );
    show(scenario);
    const bar = await screen.findByRole("button", { name: /resolved/i });
    expect(screen.queryByText("A settled point.")).toBeNull();
    expect(screen.queryByText("Agreed then.")).toBeNull();
    await userEvent.click(bar);
    expect(screen.getByText("A settled point.")).toBeInTheDocument();
    expect(screen.getByText("Agreed then.")).toBeInTheDocument();
  });

  it("marks the task's unread result as seen", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const view = show(review(), {}, (harness) => {
      harness.fake.answers.listIssueUnread = () => [{ issue_id: IDS.issue, outcome: "completed", created_at: at(53) }];
    });
    await waitFor(() => expect(view.fake.calls.some((call) => call.name === "markIssueRead")).toBe(true));
  });
});
