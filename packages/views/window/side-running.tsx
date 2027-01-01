"use client";

// What is running right now, one row per run, each with its way in and its stop.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { api } from "@multica/core/api";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Agent, AgentTask, ChatSession } from "@multica/core/types";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Square } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import type { BotCard } from "../chat/components/bot-list/bot-list-model";
import { ActorAvatar } from "../common/actor-avatar";
import { useT } from "../i18n";
import { AppLink } from "../navigation";
import { SIDE_FOCUS } from "./side-styles";
import { StopAllDialog } from "./stop-all-dialog";

/** One run in progress, as a row says it. */
export interface RunRow {
  task: AgentTask;
  name: string;
  agentName: string | undefined;
  href: string;
}

/** What is running right now, and the way to stop one of them. */
export function useRunningRuns(
  wsId: string,
  agents: readonly Agent[],
  sessions: readonly ChatSession[],
  cards: readonly BotCard[],
) {
  const { t } = useT("window");
  const { t: tChat } = useT("chat");
  const paths = useWorkspacePaths();
  const client = useQueryClient();
  const snapshot = agentTaskSnapshotOptions(wsId);
  const { data } = useQuery(snapshot);
  const stop = useMutation({
    mutationFn: (taskId: string) => api.cancelTaskById(taskId),
    onError: () => toast.error(t(($) => $.side.stop_failed)),
    onSettled: () => client.invalidateQueries({ queryKey: snapshot.queryKey }),
  });
  const runs: RunRow[] = (data ?? [])
    .filter((task) => task.status === "running")
    .map((task) => {
      const card = task.issue_id ? cards.find((candidate) => candidate.issueId === task.issue_id) : undefined;
      const session = task.chat_session_id ? sessions.find((candidate) => candidate.id === task.chat_session_id) : undefined;
      const agent = agents.find((candidate) => candidate.id === task.agent_id);
      const name =
        [card?.identifier, card?.title].filter(Boolean).join(" ") ||
        session?.title?.trim() ||
        task.trigger_summary ||
        (session ? tChat(($) => $.window.untitled) : (agent?.name ?? task.id));
      const href = task.issue_id
        ? paths.issueDetail(issueRouteRef({ id: task.issue_id, identifier: card?.identifier }))
        : session
          ? paths.chatSession(session.id)
          : paths.agentDetail(task.agent_id);
      return { task, name, agentName: agent?.name, href };
    });
  return { runs, stop };
}

export function SideRunning({
  wsId,
  agents,
  sessions,
  cards,
}: {
  wsId: string;
  agents: readonly Agent[];
  sessions: readonly ChatSession[];
  /** The tasks running, as the agent rows already name them. */
  cards: readonly BotCard[];
}) {
  const { t } = useT("window");
  const [open, setOpen] = useState(false);
  const [stopAll, setStopAll] = useState(false);
  const { runs: running, stop } = useRunningRuns(wsId, agents, sessions, cards);
  // The dialog outlives the last run it was opened for.
  const dialog = <StopAllDialog wsId={wsId} open={stopAll} onOpenChange={setStopAll} />;
  if (running.length === 0) return stopAll ? dialog : null;

  return (
    <>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn("flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-caption text-muted-foreground hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
        {t(($) => $.side.at_work, { count: running.length })}
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-80 w-80 gap-0 p-1">
        <h3 className="px-2 py-1 text-caption font-semibold text-muted-foreground">{t(($) => $.side.running)}</h3>
        {/* Only the runs scroll: stopping them all is always at hand. */}
        <ul className="min-h-0 overflow-y-auto">
          {running.map(({ task, name, agentName, href }) => {
            return (
              <li key={task.id} className="flex items-center gap-1">
                <AppLink
                  href={href}
                  onClick={() => setOpen(false)}
                  className={cn("flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 hover:bg-surface-hover", SIDE_FOCUS)}
                >
                  <ActorAvatar actorType="agent" actorId={task.agent_id} size="sm" profileLink={false} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body text-foreground">{name}</span>
                    <span className="block truncate text-caption text-muted-foreground">{agentName}</span>
                  </span>
                </AppLink>
                <button
                  type="button"
                  aria-label={t(($) => $.side.stop_run, { name })}
                  title={t(($) => $.side.stop_run, { name })}
                  disabled={stop.isPending && stop.variables === task.id}
                  onClick={() => stop.mutate(task.id)}
                  className={cn("flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50", SIDE_FOCUS)}
                >
                  <Square aria-hidden className="size-3 fill-current" />
                </button>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setStopAll(true);
          }}
          className={cn("mt-1 flex h-8 w-full shrink-0 items-center gap-2 rounded-md border-t border-border px-2 text-body text-destructive hover:bg-destructive/10", SIDE_FOCUS)}
        >
          <Square aria-hidden className="size-3 fill-current" />
          {t(($) => $.side.stop_all)}
        </button>
      </PopoverContent>
    </Popover>
    {dialog}
    </>
  );
}
