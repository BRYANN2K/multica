import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@multica/core/api";
import { issueKeys } from "@multica/core/issues/queries";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { NavigationProvider } from "../../../navigation";
import { renderWithI18n } from "../../../test/i18n";
import { ago, ME, planData, seedPlan, WS } from "./plan.fixture";

const SPEC = "## Why\n\nPeople lose their cart.\n\n## Risks\n\nNone known.";
const server = vi.hoisted(() => ({ description: "" }));
const api = vi.hoisted(() => ({
  getIssue: vi.fn(async (id: string) => ({ id, description: server.description })),
  createComment: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
  setIssueMetadata: vi.fn(async () => ({ metadata: {} })),
  updateIssue: vi.fn(async () => ({})),
  getBaseUrl: () => "",
}));
vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: new Proxy(api, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }) }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/ui/hooks/use-mobile", async (original) => ({ ...(await original<object>()), useIsMobile: () => true }));
vi.mock("../../../editor", async (original) => ({ ...(await original<object>()), ReadonlyContent: ({ content }: { content: string }) => <div>{content}</div> }));

import { PlanOrInbox } from "./plan-page";

function mount(search = "", change?: (data: ReturnType<typeof planData>) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  const data = planData();
  change?.(data);
  seedPlan(qc, data);
  for (const issue of data.issues) qc.setQueryData(issueKeys.detail(WS, issue.id), { ...issue, description: SPEC, metadata: (issue as { metadata?: object }).metadata ?? {} });
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(search), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PlanOrInbox inbox={<p>the inbox</p>} />
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
}
const go = () => fireEvent.click(screen.getByRole("button", { name: "Give my GO" }));
const post = () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post it, Kit starts" }));

beforeEach(() => {
  vi.clearAllMocks();
  server.description = SPEC;
});
afterEach(() => vi.restoreAllMocks());

describe("For you, on a phone", () => {
  it("lists only what waits, each opening its decision", () => {
    mount();
    expect([...document.querySelectorAll("[data-phone-ask]")].map((row) => row.getAttribute("data-phone-ask"))).toEqual(["answer", "review", "review", "approve"]);
    expect(screen.getByRole("link", { name: /EX-34/ }).getAttribute("href")).toBe("/acme/inbox?issue=c34");
  });

  it("AC-N4-2: a link to a card that waits opens its decision, another one the inbox", () => {
    mount("issue=c34");
    expect(screen.getByTestId("phone-decision").textContent).toContain("People lose their cart.");
    document.body.innerHTML = "";
    mount("issue=c13");
    expect(screen.getByText("the inbox")).toBeTruthy();
  });

  it("AC-N4-4: shows the exact comment, posts it once on a double tap, and the card leaves the list", async () => {
    mount("issue=c34");
    go();
    expect(screen.getByTestId("plan-approve-text").textContent).toBe("@Kit I approve the step “Go”. You can start “Making”.");
    post();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post it, Kit starts" }));
    await waitFor(() => expect(api.createComment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(api.updateIssue).toHaveBeenCalledWith("c34", { status: "making" });
    document.body.innerHTML = "";
    mount("", (data) => {
      data.timelines.c34 = [{ type: "comment", id: "go", actor_type: "member", actor_id: ME, created_at: ago(0), content: "[@Kit](mention://agent/kit) I approve the step." }];
    });
    expect([...document.querySelectorAll("[data-phone-ask]")].at(-1)!.getAttribute("data-phone-ask")).toBe("sent");
  });

  it("AC-N4-5: never says it is sent without an answer, and tries again under the same name", async () => {
    api.createComment.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mount("issue=c34");
    go();
    post();
    expect((await screen.findByRole("alert")).textContent).toContain("No answer from the server: nothing is confirmed.");
    post();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    const [first, second] = api.createComment.mock.calls.map((call) => call[7]);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it("says what the server refused", async () => {
    api.createComment.mockRejectedValueOnce(new ApiError("not allowed", 403, "Forbidden"));
    mount("issue=c34");
    go();
    post();
    expect((await screen.findByRole("alert")).textContent).toBe("Nothing was posted. not allowed");
  });

  it("AC-N4-5: says so when there is no network", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mount("issue=c34");
    expect(screen.getByRole("alert").textContent).toBe("No network. Nothing you do here is sent.");
  });

  it("AC-N4-6: refuses the GO when the spec changed since it was opened", async () => {
    mount("issue=c34");
    server.description = `${SPEC}\n\nOne more thing.`;
    go();
    post();
    expect((await screen.findByRole("alert")).textContent).toContain("The spec changed since you opened it.");
    expect(api.createComment).not.toHaveBeenCalled();
    expect((within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post it, Kit starts" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("adds a pull request to the next train, after the second tap", async () => {
    mount("issue=c31");
    fireEvent.click(screen.getByRole("button", { name: "Add to the next train" }));
    expect(api.setIssueMetadata).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(api.setIssueMetadata).toHaveBeenCalledWith("c31", "next_train", 183));
  });
});
