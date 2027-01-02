// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PROMOTION_KEY } from "@multica/core/projects/branches";
import type { IssuePullRequestSummary } from "@multica/core/types";
import { batchDecisions, type Decision, type DecisionKind } from "./pilot-model";

const decision = (number: number, kind: DecisionKind, since: number, release?: string) =>
  ({ key: `i${number}:${kind}`, kind, since, issueId: `i${number}`, card: { issue: { id: `i${number}`, number, metadata: release ? { [PROMOTION_KEY]: release } : {} } } }) as unknown as Decision;
const pull = (number: number, state = "open") => ({ repo_owner: "Example", repo_name: "shop", number, state }) as IssuePullRequestSummary;
const shape = (list: Decision[]) => list.map((d) => [d.key, d.batch?.map((card) => card.issue.number) ?? []]);

describe("what one action settles", () => {
  it("counts a release once, under the task that waited the longest", () => {
    const list = [decision(3, "approve", 30, "shop a b"), decision(9, "answer", 5), decision(2, "approve", 10, "shop a b"), decision(1, "approve", 20, "shop a b")];
    expect(shape(batchDecisions(list, {}))).toEqual([["i2:approve", [1, 3]], ["i9:answer", []]]);
  });

  it("keeps two releases, and what belongs to none, apart", () => {
    const list = [decision(1, "approve", 1, "shop a b"), decision(2, "approve", 2, "shop b c"), decision(3, "approve", 3), decision(4, "approve", 4)];
    expect(batchDecisions(list, {})).toHaveLength(4);
  });

  it("counts one pull request for several tasks once, while it is open", () => {
    const list = [decision(1, "review", 1), decision(2, "review", 2), decision(3, "review", 3)];
    expect(shape(batchDecisions(list, { i1: [pull(7)], i2: [pull(7)], i3: [pull(8)] }))).toEqual([["i1:review", [2]], ["i3:review", []]]);
    expect(batchDecisions(list, { i1: [pull(7, "merged")], i2: [pull(7, "merged")] })).toHaveLength(3);
  });

  it("never joins a question to the others: each one has its own answer", () => {
    expect(batchDecisions([decision(1, "answer", 1, "shop a b"), decision(2, "answer", 2, "shop a b")], {})).toHaveLength(2);
  });
});
