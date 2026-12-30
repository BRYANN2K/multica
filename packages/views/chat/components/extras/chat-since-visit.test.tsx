import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { I18nProvider } from "@multica/core/i18n/react";
import type { ChatMessage } from "@multica/core/types";
import enChat from "../../../locales/en/chat.json";
import { ChatSinceVisit } from "./chat-since-visit";

const task = vi.hoisted(() => ({ status: "todo" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("../../../issues/utils/status-label", () => ({ useStatusLabel: () => (status: string) => status }));
vi.mock("./chat-task-cards", () => ({
  useNamedIssues: () => new Map([["a1", ["EX-1"]]]),
  useNamedIssueData: () => ({ issues: [{ identifier: "EX-1", status: task.status }], fetching: false }),
}));
vi.mock("@multica/core/chat/pull-requests", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/chat/pull-requests")>()),
  chatPullRequestsOptions: () => ({ queryKey: ["pulls"], queryFn: () => [] }),
}));

const reply = (n: number): ChatMessage => ({
  id: `a${n}`,
  chat_session_id: "session",
  role: "assistant",
  content: "Done.",
  task_id: null,
  created_at: `2026-01-0${n}T00:00:00Z`,
});

let visibility: DocumentVisibilityState;
/** The app behind another window, or in front again. */
function show(state: DocumentVisibilityState) {
  visibility = state;
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}

beforeEach(() => {
  task.status = "todo";
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  useDiscussionStore.setState({ visits: {} });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount() {
  const client = new QueryClient();
  const view = (count: number, active: boolean) => (
    <QueryClientProvider client={client}>
      <I18nProvider locale="en" resources={{ en: { chat: enChat } }}>
        <ChatSinceVisit sessionId="session" messages={Array.from({ length: count }, (_, i) => reply(i + 1))} settled active={active} />
      </I18nProvider>
    </QueryClientProvider>
  );
  const rendered = render(view(1, true));
  return { update: (count: number, active = true) => rendered.rerender(view(count, active)) };
}

const visit = () => useDiscussionStore.getState().visits.session;
const firstVisit = () => waitFor(() => expect(visit()?.tasks).toEqual({ "EX-1": "todo" }));

describe("since your last visit", () => {
  it.each([
    { away: "the window is hidden", hidden: true },
    { away: "another tab is in front", hidden: false },
  ])("saves nothing while $away, and says what moved on return", async ({ hidden }) => {
    const { update } = mount();
    await firstVisit();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    if (hidden) show("hidden");
    update(1, hidden);
    const saved = visit();
    task.status = "done";
    update(2, hidden);
    expect(visit()).toEqual(saved);

    if (hidden) show("visible");
    update(2);
    expect(await screen.findByRole("status")).toHaveTextContent("1 new answer, EX-1 · done");
    expect(visit()?.tasks).toEqual({ "EX-1": "done" });
  });

  it("is computed again at each return", async () => {
    const { update } = mount();
    await firstVisit();
    show("hidden");
    update(2);
    show("visible");
    expect(await screen.findByRole("status")).toHaveTextContent("1 new answer");

    show("hidden");
    update(4);
    show("visible");
    expect(await screen.findByRole("status")).toHaveTextContent("2 new answers");

    show("hidden");
    show("visible");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
