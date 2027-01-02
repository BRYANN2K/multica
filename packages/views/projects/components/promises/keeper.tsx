"use client";

import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { listAllIssues } from "@multica/core/issues/list-all";
import { cardCriteria } from "@multica/core/issues/proofs";
import { useCurrentWorkspace } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { checksOf, dayOf, keepPromises, promisesOf, type KeptPromise, type PromiseCode, type PromisesApi } from "@multica/core/projects/promises";
import type { Issue, TimelineEntry } from "@multica/core/types";
import { useGradual, UNWATCHED_AFTER_MS } from "../../../common/use-gradual";
import { useT } from "../../../i18n";
import { withServerVerdicts } from "../../../issues/components/criteria/server-verdicts";
import { usePlanHost } from "../plan/plan-host";
import { isFirstPage, openIssuesOptions } from "../plan/use-plan";
import { changeRegister, useRegisters } from "./register";

/** What went wrong the last time done cards were read. Null when nothing did. */
export const keepingKey = (wsId: string) => ["promises", wsId, "keeping"] as const;

/** The day a card was done for the last time. */
function doneOn(issue: Issue, timeline: readonly TimelineEntry[]): string {
  const moves = timeline.filter((e) => e.action === "status_changed" && e.details?.to === issue.status).map((e) => e.created_at);
  return dayOf(Date.parse(moves.toSorted().at(-1) ?? issue.updated_at));
}

/** Where the code of a card was merged. Null for a card that was done without a merge. */
async function codeOf(issueId: string, host: PromisesApi): Promise<PromiseCode | null> {
  const { pull_requests: pulls } = await api.listIssuePullRequests(issueId);
  const last = pulls
    .filter((p) => p.merged_at && (p.provider ?? "github") === "github")
    .toSorted((a, b) => a.merged_at!.localeCompare(b.merged_at!))
    .at(-1);
  if (!last) return null;
  const asked = { repo: `${last.repo_owner}/${last.repo_name}`, number: last.number };
  const [merged] = await host.merged([asked]);
  if (!merged) throw new Error(`${asked.repo}#${asked.number}`);
  return merged;
}

/**
 * Adds the held criteria of each card that is done to the register of its
 * project, and has their commands tried again. Mounted with the app. Draws
 * nothing, and asks nothing of an agent.
 */
export function PromiseKeeper({ after = UNWATCHED_AFTER_MS }: { after?: number }) {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const { promises: host } = usePlanHost();
  const enabled = !useIsGuest(wsId) && wsId !== "" && host !== undefined;
  const { t } = useT("plan");
  const qc = useQueryClient();
  const settings = usePlanStore((s) => s.settings);
  const { categoryOf } = useIssueStatuses(wsId);
  const { all, projects, ready, failed } = useRegisters(wsId, enabled, after);
  // The done cards are read late too: no screen waits for them either.
  const awake = useGradual(0, after) > 0;

  // A card that leaves the open ones may be done.
  const { data: open } = useQuery({ ...openIssuesOptions(wsId), enabled });
  const openIds = useMemo(() => (isFirstPage(open) ? undefined : open?.map(({ id }) => id).toSorted().join()), [open]);
  useQuery({
    queryKey: [...keepingKey(wsId), openIds],
    enabled: enabled && awake && openIds !== undefined && projects.length > 0,
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const { keptCards, setKeptCards } = usePlanStore.getState();
      const projectOf = new Map(projects.map((p) => [p.id, p]));
      const issues = (await listAllIssues({ status_categories: ["done"] })).filter(
        (i) => i.project_id && projectOf.has(i.project_id) && categoryOf(i.status) === "done" && keptCards[i.id] !== i.updated_at,
      );
      const found = new Map<string, { promises: KeptPromise[]; read: Record<string, string> }>();
      let problem: string | null = null;
      for (const issue of issues) {
        const group = found.get(issue.project_id!) ?? { promises: [], read: {} };
        found.set(issue.project_id!, group);
        try {
          const [timeline, full, server] = await Promise.all([api.listTimeline(issue.id), api.getIssue(issue.id), api.getIssueVerdicts(wsId, issue.id)]);
          if (server.supported && server.unreadable) throw new Error(t(($) => $.train.unread_checks));
          const { rows } = withServerVerdicts(cardCriteria(full.description ?? "", timeline, settings.verdictTable, settings.proofTable), server.verdicts);
          if (promisesOf(issue, rows, null, "").length > 0) {
            group.promises.push(...promisesOf(issue, rows, await codeOf(issue.id, host!), doneOn(issue, timeline)));
          }
          group.read[issue.id] = issue.updated_at;
        } catch (error) {
          // The others still join. This one is read again next time.
          problem = `${issue.identifier}: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      for (const [projectId, { promises, read }] of found) {
        const project = projectOf.get(projectId)!;
        try {
          if (promises.length > 0) {
            await changeRegister(qc, wsId, project, (content) => keepPromises(content, promises, settings.replaceWords), {
              title: t(($) => $.promise.doc_title, { project: project.title }),
              intro: t(($) => $.promise.doc_intro),
              columns: [
                t(($) => $.promise.col_promise),
                t(($) => $.promise.col_card),
                t(($) => $.promise.col_code),
                t(($) => $.promise.col_command),
                t(($) => $.promise.col_since),
                t(($) => $.promise.col_note),
              ],
            });
          }
          setKeptCards(read);
        } catch (error) {
          problem = `${project.title}: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      qc.setQueryData(keepingKey(wsId), problem);
      return true;
    },
  });

  const checks = useMemo(() => all.flatMap(({ register }) => checksOf(register.promises)), [all]);
  useEffect(() => {
    // One that could not be read must not look like one without promises.
    if (enabled && ready && !failed) void host.watch(wsId, checks, settings.promiseMinutes);
  }, [enabled, ready, failed, host, wsId, checks, settings.promiseMinutes]);
  return null;
}
