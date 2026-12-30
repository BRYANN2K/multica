"use client";

import { useQuery } from "@tanstack/react-query";
import { chatWakeupsOptions } from "@multica/core/chat/queries";
import { issueWakeupsOptions } from "@multica/core/issues/wakeups";
import { AlarmClock } from "@multica/ui/icons";
import { useWakeupText } from "../../issues/components/wakeup-presentation";
import { useLocale, useT } from "../../i18n";
import { useBlockIssueId, useBlockSessionId, usePanelContext } from "../panel-context";
import { BlockFrame, ROW, type BlockProps } from "./frame";

interface Owed {
  id: string;
  what: string;
  when: string;
}

/** What the agent still owes on the task or the chat: its wakeups that are on. */
export function WakeupsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId, agent } = usePanelContext();
  const locale = useLocale();
  const issueId = useBlockIssueId(block);
  const sessionId = useBlockSessionId(block);
  const text = useWakeupText(wsId);
  const issue = useQuery({ ...issueWakeupsOptions(wsId, issueId ?? ""), enabled: !!issueId });
  const chat = useQuery({ ...chatWakeupsOptions(sessionId ?? ""), enabled: !!sessionId });
  const at = (iso: string | null | undefined) =>
    iso ? new Intl.DateTimeFormat(locale, { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";
  const owed: Owed[] = issueId
    ? (issue.data ?? []).filter((w) => w.enabled).map((w) => ({ id: w.id, what: w.instruction.split("\n")[0] || text.summary(w), when: at(w.next_fire_at) }))
    : (chat.data ?? [])
        .filter((w) => w.status === "active")
        .map((w) => ({ id: w.id, what: w.title, when: at(w.fire_at ?? w.next_eval_at) }));
  if (owed.length === 0) return null;
  return (
    <BlockFrame block={block} title={agent ? t(($) => $.wakeups.owes, { agent: agent.name }) : t(($) => $.block.wakeups)} icon={AlarmClock}>
      {owed.map(({ id, what, when }) => (
        <div key={id} className={ROW}>
          <span className="min-w-0 flex-1 truncate" title={what}>
            {what}
          </span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{when}</span>
        </div>
      ))}
    </BlockFrame>
  );
}
