"use client";

import type { ReactNode } from "react";
import { AlarmClock, Ban, CircleCheck, Clock, Terminal, XCircle } from "@multica/ui/icons";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useWorkspacePaths, issueRouteRef } from "@multica/core/paths";
import type { AgentTask, Issue } from "@multica/core/types";
import { failureReasonLabel } from "../../../agents/components/tabs/task-failure";
import { redactSecrets } from "../../../common/task-transcript/redact";
import { useT } from "../../../i18n";
import { stripMentionMarkdown } from "../../../issues/utils/strip-mention-markdown";
import { AppLink } from "../../../navigation";
import { runNow, waitedMs, type RunConversation } from "../../lib/run-conversation";
import { useNow } from "../chat-wakeups";
import { useStepText } from "./run-step";
import { useDurationText } from "./run-text";
import { hasEnded } from "./use-card-run";

/** One plain line of a message, for the top of the page. */
function plain(markdown: string): string {
  return stripMentionMarkdown(markdown).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
}

/**
 * What the run is doing, always on screen: the state and since when, the
 * agent's last sentence, the whole time and the part spent waiting. Once the
 * run has ended, its result takes the same place.
 */
export function RunNowCard({ task, issue, conversation }: { task: AgentTask; issue: Issue | undefined; conversation: RunConversation }) {
  const { t } = useT("chat");
  const { t: tAgents } = useT("agents");
  const paths = useWorkspacePaths();
  const duration = useDurationText();
  const stepText = useStepText();
  const clock = useNow(1000);
  const ended = hasEnded(task);
  const now = ended && task.completed_at ? Date.parse(task.completed_at) : clock;

  let icon: ReactNode;
  let title: string;
  let detail: string | null = null;
  if (task.status === "completed") {
    icon = <CircleCheck aria-hidden className="size-4 text-success" />;
    title = t(($) => $.run.completed);
  } else if (task.status === "failed") {
    icon = <XCircle aria-hidden className="size-4 text-destructive" />;
    title = t(($) => $.run.failed);
    detail = failureReasonLabel(task.failure_reason, tAgents);
  } else if (task.status === "cancelled") {
    icon = <Ban aria-hidden className="size-4 text-muted-foreground" />;
    title = t(($) => $.run.stopped);
  } else if (task.status !== "running") {
    icon = <Clock aria-hidden className="size-4 text-muted-foreground" />;
    title = task.status === "dispatched" ? t(($) => $.run.starting) : t(($) => $.bots.card_queued);
  } else {
    const doing = runNow(conversation, task.started_at);
    const time = duration(now - (doing.since ?? now));
    if (doing.kind === "waiting") {
      icon = <AlarmClock aria-hidden className="size-4 text-warning" />;
      title = t(($) => $.run.waiting_for, { time });
    } else if (doing.kind === "step") {
      icon = <Terminal aria-hidden className="size-4 text-muted-foreground" />;
      title = t(($) => $.run.working_for, { time });
      detail = stepText(doing.step);
    } else {
      icon = <Spinner aria-hidden className="size-4 text-muted-foreground" />;
      title = t(($) => $.run.thinking_for, { time });
    }
  }

  const total = task.started_at ? duration(now - Date.parse(task.started_at)) : null;
  const waited = waitedMs(conversation.waits, now);
  const error = task.status === "failed" && task.error ? redactSecrets(task.error) : null;
  const said = conversation.lastMessage ? plain(conversation.lastMessage) : null;
  return (
    <section
      aria-label={title}
      data-slot="run-now"
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 rounded-xl border bg-card px-4 py-3 text-body"
    >
      <span className="flex h-5 items-center">{icon}</span>
      <div className="flex min-w-0 items-baseline gap-x-2 @max-xl:flex-wrap">
        <strong className="shrink-0 font-semibold tabular-nums">{title}</strong>
        {detail && <span className="min-w-0 truncate text-label text-muted-foreground" title={detail}>{detail}</span>}
        {total && (
          <span className="shrink-0 text-label text-muted-foreground tabular-nums @max-xl:basis-full @xl:ml-auto @xl:pl-2">
            {waited >= 60_000
              ? t(($) => $.run.total_waited, { total, waited: duration(waited) })
              : t(($) => $.run.total, { total })}
          </span>
        )}
      </div>
      {(error || said) && (
        <p className={error ? "col-start-2 line-clamp-3 text-destructive" : "col-start-2 line-clamp-2 text-muted-foreground"}>
          {error ?? said}
        </p>
      )}
      {ended && issue && (
        <AppLink
          href={paths.issueDetail(issueRouteRef(issue))}
          newTabTitle={issue.identifier}
          className="col-start-2 w-fit rounded-sm text-label text-foreground underline underline-offset-4 outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {t(($) => $.run.open_card, { card: issue.identifier })}
        </AppLink>
      )}
    </section>
  );
}
