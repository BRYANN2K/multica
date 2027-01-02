import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { GitHubPullRequest, Issue, IssueWorkflow } from "@multica/core/types";
import { unmerged, useStepExits } from "./step-exits";

const data = vi.hoisted(() => ({ pulls: [] as { state: string; number: number }[], pending: false }));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<object>()),
  useQuery: (options: { queryKey?: readonly unknown[] }) =>
    JSON.stringify(options.queryKey).includes("pull")
      ? { data: { pull_requests: data.pulls }, isPending: data.pending }
      : { data: undefined, isPending: false },
}));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: () => "" }) }));
const CATEGORY: Record<string, string> = { fini: "done", ecarte: "closed" };
vi.mock("@multica/core/issue-statuses/hooks", () => ({
  useIssueStatuses: () => ({ categoryOf: (key: string) => CATEGORY[key] ?? "started", isParked: () => false }),
}));

const step = (status_key: string, view?: string) => ({ status_key, handler: { type: "none" }, view });
const workflow = (view?: string) =>
  ({ id: "w", steps: [step("esquisse"), step("relecture", view), step("fini")], lanes: [] }) as unknown as IssueWorkflow;
const issue = (status: string) => ({ id: "i", status, project_id: null, lane_key: null }) as unknown as Issue;
const exits = (status: string, flow: IssueWorkflow) =>
  renderHook(() => useStepExits(issue(status), flow, []), { wrapper: ({ children }: { children: ReactNode }) => <>{children}</> }).result.current;
const pull = (state: string, number: number) => ({ state, number }) as GitHubPullRequest;

describe("how a step ends", () => {
  beforeEach(() => Object.assign(data, { pulls: [], pending: false }));

  it("counts as not merged what is open, then what is a draft", () => {
    expect(unmerged([pull("draft", 1), pull("merged", 2), pull("open", 3), pull("closed", 4)]).map((pr) => pr.number)).toEqual([3, 1]);
  });

  it("ends a review with its merge while the pull request is open, whatever the step is called", () => {
    data.pulls = [{ state: "open", number: 7 }];
    expect(exits("relecture", workflow("review")).merge).toMatchObject({ number: 7 });
    // The same step once merged goes on as any other.
    data.pulls = [{ state: "merged", number: 7 }];
    expect(exits("relecture", workflow("review"))).toMatchObject({ merge: null, unmergedCount: 0 });
  });

  it("never leads to a step the task's lane skips", () => {
    const flow = {
      id: "w",
      lanes: [{ key: "longue", name: "Longue" }, { key: "courte", name: "Courte" }],
      steps: [step("esquisse"), { ...step("relecture"), lane_keys: ["longue"] }, step("fini")],
    } as unknown as IssueWorkflow;
    const on = (lane_key: string) =>
      renderHook(() => useStepExits({ ...issue("esquisse"), lane_key } as Issue, flow, [])).result.current.next;
    expect([on("longue"), on("courte")]).toEqual(["relecture", "fini"]);
  });

  it("does not ask for a merge in the middle of the work", () => {
    data.pulls = [{ state: "open", number: 7 }];
    expect(exits("esquisse", workflow("review"))).toMatchObject({ merge: null, unmergedCount: 1 });
  });

  it("never finishes a task over an open pull request, on a step with another view", () => {
    data.pulls = [{ state: "draft", number: 9 }];
    expect(exits("relecture", workflow("document"))).toMatchObject({ next: "fini", merge: { number: 9 } });
  });

  it("offers nothing until the pull requests are known", () => {
    data.pending = true;
    expect(exits("relecture", workflow("review")).pending).toBe(true);
  });
});
