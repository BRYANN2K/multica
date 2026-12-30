import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { useSpecSnapshotStore } from "@multica/core/issues/spec-snapshot-store";
import type { Attachment, GitHubPullRequest, Issue, TimelineEntry } from "@multica/core/types";
import { renderWithI18n } from "../../../test/i18n";
import { CriteriaSection } from "./criteria-section";

vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getAgentName: (id: string) => id }) }));
const openFile = vi.hoisted(() => vi.fn());
vi.mock("../deliverables/use-open-attachment", () => ({ useOpenAttachment: () => ({ open: openFile, modal: null }) }));
vi.mock("../deliverables/deliverable-thumbnail", () => ({ DeliverableThumbnail: () => null }));

const SPEC = "- AC-1: The link opens\n- AC-2: The link closes\n- AC-3: Nobody guesses it";
const picture = { id: "f1", filename: "after.png", url: "/f1", markdown_url: "/f1" } as Attachment;
const comment = (id: string, at: string, content: string, actor_id = "Builder", attachments: Attachment[] = []) =>
  ({ type: "comment", id, actor_type: "agent", actor_id, created_at: at, content, attachments }) as TimelineEntry;
const proof = comment("proof", "2026-01-02T00:00:00Z", "Commit `abc1234`\n\n| AC | Proof | To redo |\n|---|---|---|\n| AC-1 | after.png | open /share |\n| AC-2 | 3 passed | `bun test share` |", "Builder", [picture]);
const verdict = comment("verdict", "2026-01-03T00:00:00Z", "| AC | Verdict |\n|---|---|\n| AC-1 | Held |\n| AC-2 | Not held |\n| AC-3 | Not proven |", "Checker");

function show(timeline: TimelineEntry[], { description = SPEC, head = "abc1234ffff", tabbed = false } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(issuePullRequestsOptions("i1").queryKey, { pull_requests: [{ id: "p", diff_head_sha: head } as GitHubPullRequest] } as never);
  const onComment = vi.fn();
  const view = (text: string, entries: TimelineEntry[]) => (
    <QueryClientProvider client={client}>
      <CriteriaSection issue={{ id: "i1", description: text } as Issue} timeline={entries} onComment={onComment} tabbed={tabbed} />
    </QueryClientProvider>
  );
  const { rerender } = renderWithI18n(view(description, timeline));
  return { onComment, update: (text: string, entries = timeline) => rerender(view(text, entries)) };
}
const line = (id: string) => document.querySelector<HTMLElement>(`[data-criterion="${id}"]`)!;

beforeEach(() => {
  useSpecSnapshotStore.setState({ byIssue: {} });
  openFile.mockReset();
});

describe("the criteria of a card", () => {
  it("shows nothing before a proof or a check exists", () => {
    show([]);
    expect(screen.queryByTestId("criteria")).toBeNull();
  });

  it("gives each criterion its proof and its verdict, in the order of the spec", () => {
    const { onComment } = show([proof, verdict]);
    expect([...document.querySelectorAll("[data-criterion]")].map((el) => el.getAttribute("data-criterion"))).toEqual(["AC-1", "AC-2", "AC-3"]);
    expect(screen.getByText("1 of 3 met, 1 without proof")).toBeInTheDocument();
    expect(line("AC-1")).toHaveTextContent("Met Checker");
    expect(line("AC-3")).toHaveTextContent("no proof");
    fireEvent.click(within(line("AC-1")).getByRole("button", { name: "after.png" }));
    expect(openFile).toHaveBeenCalledWith(picture);

    fireEvent.click(within(line("AC-2")).getByRole("button", { expanded: false }));
    expect(within(line("AC-2")).getByText("bun test share")).toBeInTheDocument();
    fireEvent.click(within(line("AC-2")).getByRole("button", { name: "See the check of Checker" }));
    expect(onComment).toHaveBeenCalledWith("verdict");
  });

  it("keeps to what is left to look at", () => {
    show([proof, verdict]);
    fireEvent.click(screen.getByRole("button", { name: "To look at (2)" }));
    expect(line("AC-1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All (3)" }));
    expect(line("AC-1")).not.toBeNull();
  });

  it("folds away once everything holds", () => {
    show([proof, comment("all", "2026-01-04T00:00:00Z", "| AC | Verdict |\n|---|---|\n| AC-1 to AC-3 | Held |", "Checker")]);
    expect(screen.getByText("3 of 3 met, 1 without proof")).toBeInTheDocument();
    expect(line("AC-1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Criteria" }));
    expect(line("AC-1")).not.toBeNull();
  });

  it("has neither heading nor fold in a tab of its own", () => {
    show([proof, comment("all", "2026-01-04T00:00:00Z", "| AC | Verdict |\n|---|---|\n| AC-1 to AC-3 | Held |", "Checker")], { tabbed: true });
    expect(screen.queryByRole("button", { name: "Criteria" })).toBeNull();
    expect(screen.getByText("3 of 3 met, 1 without proof")).toBeInTheDocument();
    expect(line("AC-1")).not.toBeNull();
  });

  it("starts a long list with what is left", () => {
    usePlanStore.getState().changeSettings({ firstRows: 2 });
    show([proof, verdict]);
    expect(line("AC-1")).toBeNull();
    expect(line("AC-3")).not.toBeNull();
    usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS });
  });

  it("marks a proof made before the last push", () => {
    show([proof, verdict], { head: "fff0000" });
    expect(line("AC-1")).toHaveTextContent("proof of an older commit");
    expect(line("AC-3")).not.toHaveTextContent("older");
  });

  it("links to a table it cannot read, and counts nothing", () => {
    const { onComment } = show([proof, comment("odd", "2026-01-04T00:00:00Z", "| AC | Verdict |\n|---|---|\n| AC-1 | perhaps |")]);
    expect(screen.queryByText(/ of 3 met/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See the comment" }));
    expect(onComment).toHaveBeenCalledWith("odd");
  });

  it("marks only the criterion that changed after its proof", async () => {
    const { update } = show([proof, verdict]);
    await waitFor(() => expect(useSpecSnapshotStore.getState().byIssue.i1?.at).toBe(proof.created_at));
    update(SPEC.replace("The link closes", "The link closes at once"));
    expect(line("AC-2")).toHaveTextContent("changed since the proof");
    expect(line("AC-1")).not.toHaveTextContent("changed since the proof");
  });

  it("says the spec moved when nobody saw it before", () => {
    show([proof, { type: "activity", action: "description_updated", id: "e", actor_type: "member", actor_id: "m", created_at: "2026-01-05T00:00:00Z" } as TimelineEntry]);
    expect(screen.getByText("The spec changed after these proofs.")).toBeInTheDocument();
  });
});
