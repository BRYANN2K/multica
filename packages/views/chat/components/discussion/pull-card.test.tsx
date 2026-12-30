import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@multica/core/i18n/react";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import type { ChatPullRequest } from "@multica/core/chat/pull-requests";
import type { ChatWakeup } from "@multica/core/types";
import enChat from "../../../locales/en/chat.json";
import enCommon from "../../../locales/en/common.json";

const api = vi.hoisted(() => ({ watchChatPullRequest: vi.fn(), cancelChatWakeup: vi.fn(), listWorkspaces: vi.fn(async () => []) }));
vi.mock("@multica/core/api", async (original) => ({ ...(await original<typeof import("@multica/core/api")>()), api }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<typeof import("@multica/core/hooks")>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: () => "Ada" }) }));

import { PullHostProvider, type PullHost } from "./pull-host";
import { PullCard } from "./pull-card";

const SHA = "4be1c07".padEnd(40, "0");
const pull = (over: object = {}): ChatPullRequest => ({
  repo_owner: "acme",
  repo_name: "shop",
  number: 194,
  opened: true,
  head_sha: SHA,
  pull_request: {
    number: 194,
    repo_owner: "acme",
    repo_name: "shop",
    title: "Promote dev",
    state: "open",
    html_url: "https://github.com/acme/shop/pull/194",
    branch: "dev",
    snapshot_available: true,
    snapshot_fetched_at: new Date().toISOString(),
    checks_total: 3,
    checks_passed: 3,
    checks_failed: 0,
    checks_running: 0,
    checks_rollup: "success",
    mergeable: "mergeable",
    merge_state_status: "clean",
    failed_check_names: [],
    ...over,
  } as never,
});
const RED = { checks_passed: 2, checks_failed: 1, checks_rollup: "failure", failed_check_names: ["tests"] };
const WATCH = {
  id: "w1",
  status: "active",
  condition: { type: "pull_request", event: "watch", repo: "acme/shop", number: 194, watch: { rerun: 1 } },
} as unknown as ChatWakeup;

function mount(card: ChatPullRequest, { host = {}, wakeups = [] as ChatWakeup[] }: { host?: PullHost; wakeups?: ChatWakeup[] } = {}) {
  const say = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <I18nProvider locale="en" resources={{ en: { chat: enChat, common: enCommon } }}>
        <PullHostProvider value={host}>
          <PullCard startOpen pull={card} sessionId="s1" agentId="bot" wakeups={wakeups} say={say} />
        </PullHostProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return say;
}

describe("PullCard", () => {
  beforeEach(() => {
    api.watchChatPullRequest.mockReset().mockResolvedValue(WATCH);
    api.cancelChatWakeup.mockReset().mockResolvedValue(undefined);
    useDiscussionStore.getState().changeSettings({ holdToMerge: false });
  });

  it("asks for the merge of the commit on screen, once", () => {
    const say = mount(pull());
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    expect(say).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("acme/shop#194 now, at commit 4be1c07 only"));
    expect(screen.getByRole("button", { name: "Ada was asked" })).toBeDisabled();
  });

  it("opens a red check on the end of its log, and runs it again", async () => {
    const host = {
      readFailures: vi.fn(async () => [{ name: "tests", url: "https://github.com/x", log: "expected 2, got 3" }]),
      rerunFailed: vi.fn(async () => {}),
    };
    mount(pull(RED), { host });
    expect(screen.queryByRole("button", { name: "Merge" })).toBeNull();
    expect(host.readFailures).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /tests failed/ }));
    expect(await screen.findByText("expected 2, got 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Run again what failed" }));
    expect(await screen.findByRole("button", { name: "Started again" })).toBeDisabled();
    expect(host.rerunFailed).toHaveBeenCalledExactlyOnceWith("acme/shop", SHA);
  });

  it("offers neither logs nor reruns where nothing can read them", () => {
    mount(pull(RED));
    expect(screen.getByRole("button", { name: "tests failed" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Run again what failed" })).toBeNull();
  });

  it("starts the watch, and ends the one that runs", async () => {
    mount(pull());
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(api.watchChatPullRequest).toHaveBeenCalledWith("s1", { repo: "acme/shop", number: 194 }));
  });

  it("approves the merge of one commit, in the person's own words", async () => {
    const say = mount(pull({ checks_passed: 1, checks_running: 2, checks_rollup: "pending" }), { wakeups: [WATCH] });
    expect(screen.getByRole("switch")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Merge when green" }));
    await waitFor(() =>
      expect(api.watchChatPullRequest).toHaveBeenCalledWith("s1", { repo: "acme/shop", number: 194, merge_head: SHA }),
    );
    await waitFor(() => expect(say).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("at commit 4be1c07 only")));
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(api.cancelChatWakeup).toHaveBeenCalledWith("s1", "w1"));
  });

  it("has nothing left to do or to watch once merged", () => {
    mount(pull({ state: "merged", merged_at: new Date().toISOString() }));
    expect(screen.getByRole("button", { name: /#194/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
