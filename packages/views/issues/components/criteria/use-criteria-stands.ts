"use client";

import { useQueries } from "@tanstack/react-query";
import { issueVerdictsOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { readCriteriaStand, type CriteriaStand } from "@multica/core/issues/criteria-stand";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { usePlanStore } from "@multica/core/projects/plan-store";

/** `loading` and `failed` are no stand: nothing may be allowed on them. */
export type CriteriaReading = CriteriaStand | "loading" | "failed";

/** Where each task stands on its criteria, read from its text, its comments and the verdicts the server keeps. */
export function useCriteriaStands(ids: readonly string[]): ReadonlyMap<string, CriteriaReading> {
  const wsId = useWorkspaceId();
  const words = usePlanStore((s) => s.settings.verdictTable);
  // A list of tasks may not carry their text: each is read whole.
  const details = useQueries({ queries: ids.map((id) => issueDetailOptions(wsId, id)) });
  const timelines = useQueries({ queries: ids.map((id) => issueTimelineOptions(id)) });
  const verdicts = useQueries({ queries: ids.map((id) => issueVerdictsOptions(wsId, id)) });
  return new Map(
    ids.map((id, i): [string, CriteriaReading] => {
      const read = [details[i]!, timelines[i]!, verdicts[i]!];
      // What an earlier reading kept may be out of date once a new one fails.
      if (read.some((query) => query.isError)) return [id, "failed"];
      const [detail, timeline, server] = [details[i]!.data, timelines[i]!.data, verdicts[i]!.data];
      if (!detail || !timeline || !server) return [id, "loading"];
      if (server.supported && server.unreadable) return [id, "failed"];
      return [id, readCriteriaStand(detail.description ?? "", timeline, server, words)];
    }),
  );
}
