// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FactoryWorkflow, IssueStatusEntry } from "@multica/core/types";
import { orphanStatuses } from "./orphan-statuses";

const workflow = (id: string, keys: string[], draft?: string[]) =>
  ({
    id,
    steps: keys.map((status_key) => ({ status_key })),
    draft: draft ? { steps: draft.map((status_key) => ({ status_key })) } : undefined,
  }) as unknown as FactoryWorkflow;
const status = (key: string, rest: Partial<IssueStatusEntry> = {}) => ({ key, is_system: false, ...rest }) as IssueStatusEntry;

describe("orphanStatuses", () => {
  const doomed = workflow("a", ["todo", "design", "shared", "drafted", "gone"]);
  const statuses = [
    status("todo", { is_system: true }),
    status("design"),
    status("shared"),
    status("drafted"),
    status("gone", { archived_at: "2026-01-01" }),
    status("unrelated"),
  ];

  it("keeps built-in, shared, drafted, archived and unrelated steps", () => {
    const all = [doomed, workflow("b", ["shared"], ["drafted"])];
    expect(orphanStatuses(doomed, all, statuses).map((s) => s.key)).toEqual(["design"]);
  });
});
