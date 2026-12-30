import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import { issuePullRequestsOptions } from "@multica/core/github";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import type { ForkTicket, ForkTicketRef } from "@shared/fork-tickets";
import { useForkSettings } from "../shared/settings-store";
import { TicketsSection } from "./tickets-section";

const openSettings = vi.hoisted(() => vi.fn());
vi.mock("../shared/open-tab", () => ({ openSettings, followLink: vi.fn(), openReview: vi.fn() }));

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<object>()),
  useCurrentWorkspace: () => ({ id: "ws", slug: "acme", issue_prefix: "MUL" }),
}));
vi.mock("@multica/views/editor", () => ({ ReadonlyContent: ({ content }: { content: string }) => <p>{content}</p> }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const REVIEW = { id: "s1", name: "In Review", kind: "in_review" } as const;
const DONE = { id: "s2", name: "Done", kind: "done" } as const;
const ticket = (id: string, over: Partial<ForkTicket> = {}): ForkTicket => ({
  provider: "linear",
  id,
  url: `https://linear.app/acme/issue/${id}`,
  title: `Title of ${id}`,
  description: "Why it matters",
  state: REVIEW,
  assignee: null,
  priority: "none",
  ...over,
});

const tickets = {
  accounts: vi.fn(),
  connectLinear: vi.fn(),
  read: vi.fn(),
  choices: vi.fn(async () => ({ states: [REVIEW, DONE], people: [] })),
  update: vi.fn(),
  comment: vi.fn(async () => {}),
  search: vi.fn(async () => []),
};
const setIssueMetadata = vi.fn(async (_issue: string, key: string, value: unknown) => ({ metadata: { [key]: value } }));

function show(description: string, { metadata = {}, branches = [] as string[] } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(issueDetailOptions("ws", "i1").queryKey, {
    id: "i1",
    identifier: "MUL-1",
    title: "Wave one",
    description,
    status: "in_progress",
    metadata,
  } as never);
  client.setQueryData(issuePullRequestsOptions("i1").queryKey, {
    pull_requests: branches.map((branch, at) => ({
      id: branch,
      number: 40 + at,
      branch,
      state: "open",
      title: branch,
      repo_owner: "acme",
      repo_name: "site",
    })),
  } as never);
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={client}>
        <TicketsSection issueId="i1" />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

let known: ForkTicket[];
beforeEach(() => {
  vi.clearAllMocks();
  known = [ticket("ABC-1"), ticket("ABC-2")];
  tickets.accounts.mockResolvedValue({ linear: { name: "kim", teams: ["ABC", "MUL"] }, linearError: null, github: null });
  tickets.read.mockImplementation(async (refs: ForkTicketRef[]) => ({
    tickets: known.filter(({ id }) => refs.some((ref) => ref.id === id)),
    errors: {},
  }));
  setApiInstance({ setIssueMetadata } as never);
  window.desktopAPI = { forkWorkbench: { tickets } } as never;
});

describe("TicketsSection", () => {
  it("links the ticket of a pull request, and only offers those of the text", async () => {
    show("ABC-1, then ABC-2, ABC-3 and MUL-9", { branches: ["feat/abc-1-first"] });
    await screen.findByText("Title of ABC-1");
    expect(screen.getByText("#40")).toBeTruthy();
    // ABC-3 does not exist, and MUL-9 is an issue of this workspace.
    expect(screen.getByText("1 more in the text")).toBeTruthy();
    expect(setIssueMetadata.mock.calls).toEqual([["i1", "linear.ABC-1", "https://linear.app/acme/issue/ABC-1"]]);
  });

  it("does not link again what was taken off", async () => {
    show("Nothing here", { metadata: { "linear.ABC-2": false }, branches: ["feat/abc-2-second"] });
    await waitFor(() => expect(tickets.accounts).toHaveBeenCalled());
    expect(screen.queryByText("Title of ABC-2")).toBeNull();
    expect(setIssueMetadata).not.toHaveBeenCalled();
  });

  it("changes the status where the ticket lives, and puts it back when refused", async () => {
    show("", { metadata: { "linear.ABC-1": "https://linear.app/acme/issue/ABC-1" } });
    tickets.update.mockRejectedValue(new Error("Error invoking remote method 'x': Error: Not your team"));
    fireEvent.click(await screen.findByLabelText("Status of ABC-1: In Review"));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Done" }));
    await waitFor(() => expect(tickets.update).toHaveBeenCalledWith({ provider: "linear", id: "ABC-1" }, { stateId: "s2" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("ABC-1 was not changed", { description: "Not your team" }));
    expect(await screen.findByLabelText("Status of ABC-1: In Review")).toBeTruthy();
  });

  it("asks for Linear when the issue names its tickets", async () => {
    tickets.accounts.mockResolvedValue({ linear: null, linearError: null, github: null });
    show("See ABC-1", { branches: ["feat/abc-1-first"] });
    expect(await screen.findByText("This issue names Linear tickets")).toBeTruthy();
    expect(setIssueMetadata).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(openSettings).toHaveBeenCalledWith("tickets");
  });

  it("says that Linear does not answer, rather than asking to connect again", async () => {
    tickets.accounts.mockResolvedValue({ linear: null, linearError: "Linear did not answer", github: null });
    show("See ABC-1", { metadata: { "linear.ABC-1": "https://linear.app/acme/issue/ABC-1" } });
    expect(await screen.findByText("Linear did not answer")).toBeTruthy();
    expect(screen.queryByText("This issue names Linear tickets")).toBeNull();
  });

  it("leaves linking to the person when that was chosen", async () => {
    useForkSettings.setState({ linkBranchTickets: false });
    show("", { branches: ["feat/abc-1-first"] });
    expect(await screen.findByText("1 more in the text")).toBeTruthy();
    expect(setIssueMetadata).not.toHaveBeenCalled();
    useForkSettings.setState({ linkBranchTickets: true });
  });

  it("keeps a Jira link without reading it", async () => {
    show("", { metadata: { "jira.SHOP-4": "https://acme.atlassian.net/browse/SHOP-4" } });
    expect(await screen.findByText("SHOP-4")).toBeTruthy();
  });
});
