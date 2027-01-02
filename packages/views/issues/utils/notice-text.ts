"use client";

/**
 * The notices the server writes itself, in the reader's language. A known code
 * is worded from the locale files with the workspace's own step and agent
 * names; anything else keeps the text as the server wrote it.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { isBuiltInIssueStatus } from "@multica/core/issue-statuses";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { CommentNotice, TimelineEntry } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { useLocale, useT } from "../../i18n";
import { useStatusLabel } from "./status-label";

const text = (value: unknown) => (typeof value === "string" ? value : "");
const num = (value: unknown) => (typeof value === "number" ? value : 0);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const escapeMarkdown = (value: string) => value.replace(/[\\`*_[\]<>|~]/g, "\\$&");

export function useLocalizedNotices(entries: TimelineEntry[]): TimelineEntry[] {
  const { t } = useT("tasks");
  const locale = useLocale();
  const wsId = useCurrentWorkspace()?.id ?? "";
  const statusLabel = useStatusLabel(wsId);
  const { entryOf } = useIssueStatuses(wsId);
  const { data: agents } = useQuery({
    ...agentListOptions(wsId),
    enabled: !!wsId && entries.some((entry) => !!entry.notice?.values?.agent_id),
  });

  return useMemo(() => {
    if (!entries.some((entry) => entry.notice)) return entries;

    const step = (key: unknown, fallback: unknown, own?: unknown) =>
      // What the task's workflow calls it comes before the name of its status.
      text(own) ||
      (isBuiltInIssueStatus(text(key)) || entryOf(text(key)) ? statusLabel(text(key)) : text(fallback) || text(key));

    const word = (notice: CommentNotice): string | null => {
      const v = notice.values ?? {};
      const agent = () =>
        agents?.find((a) => a.id === v.agent_id)?.name || text(v.agent_name) || t(($) => $.notice.assigned_agent);
      switch (notice.code) {
        case "returns_held":
          return t(($) => $.notice.returns_held, {
            step: step(v.step, v.step_name, v.step_own_name),
            count: num(v.returns),
            max: num(v.max_returns),
          });
        case "run_not_started":
          return t(($) => $.notice.run_not_started, { step: step(v.step, v.step_name, v.step_own_name) });
        case "merged_before_person":
          return t(($) => $.notice.merged_before_person, {
            prs: text(v.pull_requests),
            step: step(v.step, v.step_name, v.step_own_name),
            person: escapeMarkdown(text(v.person_name)) || t(($) => $.notice.a_person),
          });
        case "checks_failed": {
          const requests = list(v.pull_requests).map((raw) => {
            const pr = (raw ?? {}) as Record<string, unknown>;
            const names = list(pr.checks).map(text).filter(Boolean).join(", ") || t(($) => $.notice.unnamed_check);
            const checks = num(pr.more) > 0 ? t(($) => $.notice.and_more, { checks: names, count: num(pr.more) }) : names;
            return `- [${text(pr.label)}](${text(pr.url)}): ${checks}`;
          });
          const outcome = text(v.target)
            ? t(($) => $.notice.sent_back, { step: step(v.target, v.target_name, v.target_own_name) })
            : t(($) => $.notice.stays, { step: step(v.step, v.step_name, v.step_own_name) });
          return [t(($) => $.notice.checks_failed), requests.join("\n"), outcome].filter(Boolean).join("\n\n");
        }
        case "invocation_denied":
          return t(($) => $.notice.invocation_denied);
        case "mentions_denied": {
          const at = new Date(text(v.at));
          if (Number.isNaN(at.getTime())) return null;
          const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "long" }).format(at);
          // The names are the ones typed: a target the writer may not see is never looked up.
          const lines = list(v.mentions).map((name) => `- ${t(($) => $.notice.mention_denied, { name: escapeMarkdown(text(name)) })}`);
          return [t(($) => $.notice.mentions_denied, { date }), lines.join("\n")].join("\n\n");
        }
        case "runtime_access_denied":
          return t(($) => $.notice.runtime_access_denied, { name: agent() });
        case "runtime_profile_missing":
          return t(($) => $.notice.runtime_profile_missing, { name: agent() });
        case "runtime_reinstall":
          return t(($) => $.notice.runtime_reinstall, { name: agent() });
        case "runtime_repair":
          return [
            t(($) => $.notice.runtime_repair, { name: agent() }),
            `\`\`\`${text(v.shell) || "bash"}\n${text(v.command)}\n\`\`\``,
            t(($) => $.notice.runtime_repair_after),
          ].join("\n\n");
        default:
          return null;
      }
    };

    return entries.map((entry) => {
      const worded = entry.notice ? word(entry.notice) : null;
      return worded === null ? entry : { ...entry, notice_text: worded };
    });
  }, [entries, agents, t, locale, statusLabel, entryOf]);
}
