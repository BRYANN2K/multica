"use client";

import { useMemo } from "react";
import { useActorName } from "@multica/core/workspace/hooks";
import { useWorkspaceId } from "@multica/core/hooks";
import type { IssueWaitingSummaryRow } from "@multica/core/types";
import { useViewingTimezone } from "../../../common/use-viewing-timezone";
import { useLocale, useT } from "../../../i18n";
import { formatWakeupTime, useWakeupText } from "../../../issues/components/wakeup-presentation";

/** An hour today, a date and an hour before. */
export function useClock(): (at: number | string) => string {
  const locale = useLocale();
  const timezone = useViewingTimezone();
  return (at) => formatWakeupTime(typeof at === "number" ? new Date(at).toISOString() : at, locale, timezone);
}

/** `EX-1, EX-2 and EX-3` in the reader's language. */
export function useListText(): (parts: readonly string[]) => string {
  const locale = useLocale();
  return useMemo(() => {
    const format = new Intl.ListFormat(locale, { type: "conjunction" });
    return (parts) => format.format(parts);
  }, [locale]);
}

/** What a card waits for besides another card. */
export function useWaitText(): (wait: IssueWaitingSummaryRow) => string {
  const { t } = useT("inbox");
  const { t: tIssues } = useT("issues");
  const clock = useClock();
  const wakeup = useWakeupText(useWorkspaceId());
  return (wait) => {
    if (wait.waiting_source === "blockers_done") return tIssues(($) => $.wakeups.wait.blockers_done);
    if (wait.condition) return wakeup.waiting(wait);
    if (wait.waiting_source === "child_done") return tIssues(($) => $.wakeups.wait.children_all);
    if (wait.kind === "at" && wait.next_fire_at) return t(($) => $.waiting.resumes_at, { time: clock(wait.next_fire_at) });
    return wakeup.waiting(wait);
  };
}

export function useAgentName(): (id: string) => string {
  const { getAgentName } = useActorName();
  return getAgentName;
}
