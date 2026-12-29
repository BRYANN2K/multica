import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { I18nProvider } from "@multica/core/i18n/react";
import type { ForkChangedFile, ForkIssueWork, ForkPullCode } from "@shared/fork-workbench";

const state = vi.hoisted(() => ({ sent: vi.fn(), tasks: [] as unknown[] }));
const ISSUE = { id: "issue-1", identifier: "MUL-1", title: "Fix things", assignee_type: "agent", assignee_id: "agent-1" };
const pr = (number: number, patch = {}) => ({
  id: `pr-${number}`, provider: "github", repo_owner: "acme", repo_name: "app", number, title: `Change ${number}`,
  state: "open", html_url: `https://example.test/pr/${number}`, branch: `b-${number}`, pr_updated_at: "2026-01-01T00:00:00Z",
  additions: 2, deletions: 0, changed_files: 2, ...patch,
});

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/issues/queries", async (original) => ({
  ...(await original<typeof import("@multica/core/issues/queries")>()),
  issueDetailOptions: () => ({ queryKey: ["issue"], queryFn: async () => ISSUE }),
  issueTasksOptions: () => ({ queryKey: ["tasks"], queryFn: async () => state.tasks }),
}));
vi.mock("@multica/core/issues/mutations", () => ({
  useCreateComment: () => ({
    isPending: false,
    mutate: (body: { content: string }, { onSuccess }: { onSuccess: () => void }) => {
      state.sent(body.content);
      onSuccess();
    },
  }),
}));
vi.mock("@multica/core/github", () => ({
  issuePullRequestsOptions: () => ({
    queryKey: ["prs"],
    queryFn: async () => ({ pull_requests: [pr(1, { state: "merged" }), pr(2), pr(3)] }),
  }),
}));
vi.mock("@multica/core/workspace/queries", () => ({
  agentListOptions: () => ({
    queryKey: ["agents"],
    queryFn: async () => [
      { id: "agent-1", name: "Builder", description: "", archived_at: null },
      { id: "agent-2", name: "Lead", description: "", archived_at: null },
    ],
  }),
}));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<typeof import("@multica/core/paths")>()),
  useWorkspacePaths: () => ({ issueDetail: (ref: string) => `/acme/issues/${ref}` }),
}));
vi.mock("@multica/views/navigation", () => ({
  AppLink: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@multica/views/common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("./file-diff", () => ({ FileDiff: () => null }));

import { IssueReviewPage } from "./issue-review-page";
import { RESOURCES } from "@multica/views/locales";
import { englishT } from "../shared/english-t";
import { pendingWork } from "./issue-code";
import { leadFiles } from "./review-model";
import { useReviewStore } from "./review-store";

const file = (path: string, signature = "1", additions = 1): ForkChangedFile => ({
  path, status: "M", additions, deletions: 0, binary: false, signature,
});
const code = (number: number, patch = {}): ForkPullCode => ({
  number, ok: true, baseSha: "b".repeat(40), headSha: `${number}`.repeat(40), baseBranch: "main",
  files: [file("src/a.ts"), file("src/b.ts")], conflicts: [], ...patch,
});
let codes: ForkPullCode[] = [];
let work: ForkIssueWork[] = [];

const REVIEW = "pr:acme/app#2";
const KEY = "acme/app#2";
const row = (name: RegExp) => within(screen.getByRole("navigation", { name: "Pull requests" })).getByRole("button", { name });
const shownFiles = () => screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"));

function renderPage(search = "") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider resources={RESOURCES} locale="en">
        <MemoryRouter initialEntries={[`/acme/review/issue-1${search}`]}>
          <Routes>
            <Route path="/:slug/review/:issueId" element={<IssueReviewPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  state.sent.mockReset();
  codes = [code(1), code(2), code(3)];
  work = [];
  useReviewStore.setState({ viewed: {}, viewedAt: {}, asked: {}, notes: {}, folds: {}, active: {}, jump: null });
  Object.assign(window, {
    desktopAPI: {
      forkWorkbench: {
        readPulls: async () => ({ root: "/repo", isBare: true, offline: null, pulls: codes }),
        readIssueWork: async () => work,
        listChanges: vi.fn(async () => ({ ok: true, baseSha: "", headSha: "", files: [file("src/a.ts", "x", 7)] })),
      },
    },
  });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  Element.prototype.scrollTo = vi.fn() as never;
  Element.prototype.scrollIntoView = vi.fn();
});

describe("issue review", () => {
  it("starts at the first pull request with something left to read", async () => {
    useReviewStore.setState({ viewed: { [REVIEW]: { "src/a.ts": "1", "src/b.ts": "1" } } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Change 3" })).toBeInTheDocument();
    expect(row(/#2/)).toHaveTextContent("2/2");
    expect(screen.getByText("2 files left to read")).toBeInTheDocument();
  });

  it("stays on a pull request while its last file is ticked", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Change 2" });
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    await waitFor(() => expect(row(/#2/)).toHaveTextContent("2/2"));
    expect(screen.getByRole("heading", { name: "Change 2" })).toBeInTheDocument();
  });

  it("asks to read again only what changed, and shows what moved since", async () => {
    codes[1] = code(2, { files: [file("src/a.ts", "1", 9), file("src/b.ts")] });
    useReviewStore.getState().setViewed(REVIEW, "src/a.ts", "old", "0".repeat(40));
    useReviewStore.getState().setViewed(REVIEW, "src/b.ts", "1", "0".repeat(40));
    renderPage(`?pull=${encodeURIComponent(KEY)}`);
    await screen.findByRole("heading", { name: "Change 2" });
    expect(row(/#2/)).toHaveTextContent("1/2");
    fireEvent.click(screen.getByRole("button", { name: "Since my last read" }));
    expect(shownFiles()).toEqual(["src/a.ts"]);
    const section = screen.getByRole("region", { name: "src/a.ts" });
    await within(section).findByText("since 00000000");
    expect(section).toHaveTextContent("+7");
    // Ticked, it stays on screen, and counts as read at the latest commit.
    fireEvent.click(within(section).getByRole("checkbox"));
    expect(shownFiles()).toEqual(["src/a.ts"]);
    expect(useReviewStore.getState().viewed[REVIEW]!["src/a.ts"]).toBe("1");
    expect(useReviewStore.getState().viewedAt[REVIEW]!["src/a.ts"]).toBe("2".repeat(40));
  });

  it("sends every note back as one comment, to the agent on the issue", async () => {
    const note = (id: string, path: string) => ({
      id, path, body: `note ${id}`, quote: "code", after: [1, 1] as [number, number], comparison: "x", createdAt: 0,
    });
    useReviewStore.setState({ notes: { [REVIEW]: [note("one", "src/a.ts"), note("two", "src/b.ts")] } });
    renderPage(`?pull=${encodeURIComponent(KEY)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Send back to Builder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    expect(state.sent).toHaveBeenCalledTimes(1);
    const content = state.sent.mock.calls[0]![0] as string;
    expect(content).toMatch(/^\[@Builder\]\(mention:\/\/agent\/agent-1\)/);
    expect(content).toContain("[#2](https://example.test/pr/2)");
    expect(content).toContain("note one");
    expect(content).toContain("note two");
    expect(useReviewStore.getState().notes[REVIEW]).toEqual([]);
  });

  it("asks for a merge without guessing who may do it, and names the code read", async () => {
    codes[1] = code(2, { conflicts: ["CHANGELOG.md"] });
    renderPage(`?pull=${encodeURIComponent(KEY)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Ask to merge #2" }));
    const send = await screen.findByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    expect(screen.getByText("2 files not read yet.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your request" })).toHaveValue(
      "Fix the conflict in `CHANGELOG.md`, then merge #2 into main. The code I read is `22222222`.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Agent to ask" }));
    fireEvent.click(await screen.findByText("Lead"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(state.sent.mock.calls[0]![0]).toMatch(
      /^\[@Lead\]\(mention:\/\/agent\/agent-2\) Fix the conflict[^]*\n\n\[acme\/app#2\]\(https:\/\/example\.test\/pr\/2\)$/,
    );
  });

  it("opens the work no pull request has yet", async () => {
    work = [{ root: "/work", name: "work", branch: "b-9", base: "origin/main", uncommitted: 2, branches: [{ name: "b-9", commits: 1 }] }];
    renderPage();
    await screen.findByRole("heading", { name: "Change 2" });
    fireEvent.click(await screen.findByRole("button", { name: "2 files not committed" }));
    expect(await screen.findByRole("heading", { name: "Work in progress" })).toBeInTheDocument();
  });
});

describe("pendingWork", () => {
  it("leaves out branches that have a pull request", () => {
    const found = pendingWork(
      englishT,
      [{ root: "/w", name: "w", branch: "a", base: "main", uncommitted: 0, branches: [{ name: "a", commits: 2 }, { name: "b", commits: 1 }] }],
      [{ pr: pr(1, { branch: "a" }) as never }],
    );
    expect(found.map(({ label }) => label)).toEqual(["b, 1 commit not in a pull request here"]);
  });
});

describe("leadFiles", () => {
  it("puts code before tests, docs and generated files", () => {
    const files = [file("pnpm-lock.yaml", "1", 900), file("docs/a.md", "1", 80), file("src/a.test.ts", "1", 70), file("src/small.ts", "1", 2), file("src/big.ts", "1", 50)];
    expect(leadFiles(files, 3).map(({ path }) => path)).toEqual(["src/big.ts", "src/small.ts", "docs/a.md"]);
  });
});
