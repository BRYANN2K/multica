import type { FactoryWorkflow, IssueStatusEntry } from "@multica/core/types";

/**
 * The custom steps only this factory lists: deleting it leaves them behind in
 * the status catalog. Whether a task still sits on one is the server's to say,
 * which refuses to archive it then.
 */
export function orphanStatuses(
  doomed: FactoryWorkflow,
  workflows: readonly FactoryWorkflow[],
  statuses: readonly IssueStatusEntry[],
): IssueStatusEntry[] {
  const own = new Set(doomed.steps.map((step) => step.status_key));
  const elsewhere = new Set(
    workflows
      .filter((w) => w.id !== doomed.id)
      .flatMap((w) => [...w.steps, ...(w.draft?.steps ?? [])].map((step) => step.status_key)),
  );
  return statuses.filter((s) => !s.is_system && !s.archived_at && own.has(s.key) && !elsewhere.has(s.key));
}
