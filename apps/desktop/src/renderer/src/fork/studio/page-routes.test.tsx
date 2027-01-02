import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { InboxPage } from "@/pages/inbox-page";
import { PipelineRoute, TrackerRoute } from "./page-routes";

const at = vi.hoisted(() => ({ studio: true, search: "" }));
vi.mock("./routes", () => ({ useStudioFrame: () => at.studio }));
vi.mock("@multica/views/navigation", () => ({ useNavigation: () => ({ searchParams: new URLSearchParams(at.search) }) }));
vi.mock("@multica/views/factory", () => ({ FactoryPage: () => <p>factory</p> }));
vi.mock("@multica/views/window/pipeline", () => ({ PipelinePage: (props: { projectId: string }) => <p>{`pipeline of ${props.projectId}`}</p> }));
vi.mock("@multica/views/window/inbox", () => ({ StudioInbox: () => <p>decisions</p> }));
vi.mock("@multica/views/inbox", () => ({ InboxPage: () => <p>notifications</p> }));
vi.mock("@multica/views/projects/plan", () => ({ PlanOrInbox: () => <p>plan</p> }));
vi.mock("@multica/views/issues/components", () => ({ IssueDetail: () => null }));
vi.mock("@/pages/issue-detail-page", () => ({ IssueBrowserFrame: () => null }));
vi.mock("../tracker/studio-issues", () => ({ StudioIssues: () => <p>issues to read</p> }));
vi.mock("../tracker/tracker-page", () => ({ TrackerPage: () => <p>tracker</p> }));

beforeEach(() => Object.assign(at, { studio: true, search: "" }));

it.each([
  ["project=p1", "pipeline of p1"],
  ["", "factory"],
  ["project=p1&factory=w1", "factory"],
  ["project=p1&show=models", "factory"],
  ["project=p1&edit=steps", "factory"],
])("opens /factory?%s on %s", (search, page) => {
  at.search = search;
  render(<PipelineRoute />);
  expect(screen.getByText(page)).toBeInTheDocument();
});

it.each([
  [true, ["decisions", "issues to read"]],
  [false, ["plan", "tracker"]],
])("gives the frame its own inbox and issues: %s", (studio, pages) => {
  Object.assign(at, { studio, search: "project=p1" });
  render(
    <>
      <InboxPage />
      <TrackerRoute />
      <PipelineRoute />
    </>,
  );
  for (const page of pages) expect(screen.getByText(page)).toBeInTheDocument();
  expect(!!screen.queryByText("factory")).toBe(!studio);
});
