import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import { markForCoalescedRefresh } from "../realtime/coalesced-refresh";
import { deliveryKeys } from "./queries";

/** A server without the endpoint is not asked again on every event. */
const supported: QueryFilters["predicate"] = (query) => (query.state.data as { supported?: boolean } | undefined)?.supported !== false;

const filters = (keys: readonly (readonly unknown[])[]): QueryFilters[] => keys.map((queryKey) => ({ queryKey, predicate: supported }));

/**
 * Keeps links up to date when someone else, or another window, writes them or
 * moves a task of a path. Forms keep their own words: only reads are refreshed.
 */
export function refreshDeliveryOnEvent(qc: QueryClient, wsId: string, type: string): void {
  // A path names several tasks: any of them changing changes it.
  if (type === "issue:handoffs_changed" || type === "issue:updated" || type === "issue:deleted") {
    markForCoalescedRefresh(qc, wsId, filters([deliveryKeys.linkLists(wsId), deliveryKeys.issueVersions(wsId)]));
  }
  // What waits on a road follows merges; versions name tasks and their steps.
  const prefix = type.split(":")[0];
  if (type === "project:versions_changed" || prefix === "pull_request" || prefix === "project_resource" || type === "project:updated" || type === "issue:updated" || type === "issue:deleted") {
    markForCoalescedRefresh(qc, wsId, filters([deliveryKeys.projects(wsId), deliveryKeys.issueVersions(wsId)]));
  }
}
