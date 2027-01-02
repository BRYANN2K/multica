import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import { markForCoalescedRefresh } from "../realtime/coalesced-refresh";
import { factoryKeys } from "./queries";

/** A server without the endpoint is not asked again on every event. */
const supported: QueryFilters["predicate"] = (query) => {
  const data = query.state.data as { supported?: boolean; pages?: { supported?: boolean }[] } | undefined;
  return data?.supported !== false && data?.pages?.[0]?.supported !== false;
};

function filters(keys: readonly (readonly unknown[])[]): QueryFilters[] {
  return keys.map((queryKey) => ({ queryKey, predicate: supported }));
}

/** Events that move a task, its run, or what it waits for. */
const IGNORED_TASK_EVENTS = new Set(["task:message", "task:progress", "task:usage", "task:owner_completed"]);

/**
 * Refreshes the factory from the events the app already receives. Refetches are
 * coalesced (one round per second at most, none while the window is hidden), so
 * a burst of writes costs one request per mounted query.
 */
export function refreshFactoryOnEvent(qc: QueryClient, wsId: string, type: string, payload: unknown): void {
  const prefix = type.split(":")[0] ?? "";
  const work = () => [
    factoryKeys.lives(wsId),
    factoryKeys.taskLists(wsId),
    factoryKeys.summaries(wsId),
    factoryKeys.pipelines(wsId),
    factoryKeys.counts(wsId),
    factoryKeys.cardFactLists(wsId),
  ];
  switch (prefix) {
    case "task":
      if (IGNORED_TASK_EVENTS.has(type)) return;
      markForCoalescedRefresh(qc, wsId, filters(work()));
      return;
    case "issue":
      if (type === "issue:handoffs_changed") {
        const id = (payload as { issue_id?: unknown } | null)?.issue_id;
        markForCoalescedRefresh(qc, wsId, filters([typeof id === "string" ? factoryKeys.handoffs(wsId, id) : factoryKeys.handoffLists(wsId)]));
      }
    case "issue_workflow":
    case "project":
      markForCoalescedRefresh(qc, wsId, filters(work()));
      return;
    case "comment":
    case "inbox":
      // Questions and their answers change who waits.
      markForCoalescedRefresh(qc, wsId, filters(work()));
      return;
    case "issue_status":
      // A studio is named after its step's status.
      markForCoalescedRefresh(qc, wsId, filters([factoryKeys.pipelines(wsId)]));
      return;
    case "pull_request":
      markForCoalescedRefresh(qc, wsId, filters([factoryKeys.counts(wsId), factoryKeys.cardFactLists(wsId)]));
      return;
    case "verdict": {
      const issueId = (payload as { issue_id?: unknown } | null)?.issue_id;
      markForCoalescedRefresh(
        qc,
        wsId,
        filters([
          typeof issueId === "string" ? factoryKeys.verdicts(wsId, issueId) : factoryKeys.verdictLists(wsId),
          factoryKeys.cardFactLists(wsId),
        ]),
      );
      return;
    }
  }
}
