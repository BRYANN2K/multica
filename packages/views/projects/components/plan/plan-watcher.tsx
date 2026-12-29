"use client";

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useCurrentWorkspace } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { showSystemNotification } from "@multica/core/platform";
import { agentToRestart, nobodyNotices } from "@multica/core/projects/owner";
import { labelKeys } from "@multica/core/labels";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { agentListOptions } from "@multica/core/workspace/queries";
import { useT } from "../../../i18n";
import { startAgent } from "./plan-actions";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { usePlan } from "./use-plan";

/** Labels keep their colour in the workspace, so it is a value and not a token. */
const LABEL_COLOR = "#6366f1";

/**
 * Says once when a card has had nobody for too long, and restarts a crashed
 * run once when the person turned that on. Mounted with the app, so it works
 * whatever page is open. Draws nothing.
 */
export function PlanWatcher() {
  const workspace = useCurrentWorkspace();
  const wsId = workspace?.id ?? "";
  const guest = useIsGuest(wsId);
  const { t } = useT("plan");
  const plan = usePlan(wsId, !guest);
  const { data: agents } = useQuery({ ...agentListOptions(wsId), enabled: !!wsId && !guest });
  const { data: runtimes } = useQuery({ ...runtimeListOptions(wsId), enabled: !!wsId && !guest });
  const autoRestart = usePlanStore((s) => s.settings.autoRestart);
  const starting = useRef(new Set<string>());
  const slug = workspace?.slug ?? "";
  const decisionLabel = usePlanStore((s) => s.settings.decisionLabel);
  const qc = useQueryClient();
  // Agents put this label on a card only a person can settle. It is made once.
  useQuery({
    queryKey: ["plan", wsId, "decision-label", decisionLabel],
    enabled: !!wsId && !guest && usePlanStore.getState().madeLabels[wsId] !== decisionLabel,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { labels } = await api.listLabels();
      if (!labels.some(({ name }) => name.toLowerCase() === decisionLabel.toLowerCase())) {
        await api.createLabel({ name: decisionLabel, color: LABEL_COLOR, description: t(($) => $.decision.label) });
        void qc.invalidateQueries({ queryKey: labelKeys.all(wsId) });
      }
      usePlanStore.getState().setMadeLabel(wsId, decisionLabel);
      return true;
    },
  });
  const ready = !guest && !!wsId && !plan.loading && !plan.failed;

  useEffect(() => {
    if (!ready) return;
    const store = usePlanStore.getState();
    const before = store.notices[wsId] ?? {};
    // A card someone waits on in "For you" is not alone.
    const owners = new Map(plan.cards.filter((c) => c.ask === null).map((c) => [c.issue.id, c.owner]));
    const { notify, reported } = nobodyNotices(owners, before, plan.now, store.settings.nobodyAfterMinutes * 60_000);
    if (JSON.stringify(before) !== JSON.stringify(reported)) store.setNotices(wsId, reported);
    for (const issueId of notify) {
      const issue = plan.cards.find((c) => c.issue.id === issueId)!.issue;
      showSystemNotification({
        slug,
        itemId: `nobody-${issueId}-${reported[issueId]}`,
        issueKey: issueId,
        title: t(($) => $.nobody.title),
        body: `${issue.identifier} ${issue.title}`,
      });
    }
  }, [ready, plan.cards, plan.now, wsId, slug, t]);

  useEffect(() => {
    if (!ready || !autoRestart) return;
    for (const card of plan.cards) {
      const { issue, owner } = card;
      if (card.ask !== null || starting.current.has(issue.id)) continue;
      const agentId = agentToRestart({
        issue,
        owner,
        tasks: plan.tasksByIssue.get(issue.id) ?? [],
        workflow: plan.workflowOf(issue),
        restartedAt: usePlanStore.getState().restarted[issue.id],
        now: plan.now,
      });
      const agent = agentId && agents?.find((a) => a.id === agentId);
      if (!agent || runtimes?.find((r) => r.id === agent.runtime_id)?.status !== "online") continue;
      starting.current.add(issue.id);
      // Written down before the start: a second crash must never start a second one.
      usePlanStore.getState().setRestarted(issue.id, issue.status);
      void startAgent(issue, agent.id)
        // The note starts nothing: the agent is already on its way.
        .then(() => api.createComment(issue.id, t(($) => $.nobody.restarted_note, { agent: agent.name }), undefined, undefined, undefined, [agent.id]))
        .catch(() => {})
        .finally(() => starting.current.delete(issue.id));
    }
  }, [ready, autoRestart, plan, agents, runtimes, t]);

  return null;
}
