"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { CircleDashed, FileText, List } from "@multica/ui/icons";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { fileChangesOptions } from "@multica/core/agents/file-changes";
import { useTaskMessages } from "@multica/core/chat/queries";
import { useRunViewStore } from "@multica/core/chat/run-view-store";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { commentSupplementReceipts, deliveredSteersForTask } from "@multica/core/issues/run-steering";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { Agent, AgentTask, Issue, TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { ActorAvatar } from "../../../common/actor-avatar";
import { AgentTranscriptDialog, buildTimeline } from "../../../common/task-transcript";
import { useT } from "../../../i18n";
import { SteerReceipts } from "../../../issues/components/steer-receipts";
import { BreadcrumbHeader } from "../../../layout/breadcrumb-header";
import { CollectionPageState } from "../../../layout/collection-page";
import { AppLink } from "../../../navigation";
import { useLocalDaemonStatus } from "../../../platform/use-local-daemon-status";
import { usePlanHost } from "../../../projects/components/plan/plan-host";
import { buildRunConversation } from "../../lib/run-conversation";
import { CHAT_COLUMN, CHAT_GUTTER } from "../chat-column";
import { RunComposer } from "./run-composer";
import { RunNowCard } from "./run-now";
import { RunFolderContext } from "./run-pictures";
import { RunRows, SteerMessage } from "./run-rows";
import { hasEnded, useCardRun } from "./use-card-run";

const NO_ENTRIES: TimelineEntry[] = [];
const NO_IDS: readonly string[] = [];

/** The run an agent has on a card, read as a conversation with that agent. */
export function RunView({ wsId, issueId, agentId, agent, leading }: {
  wsId: string;
  issueId: string;
  agentId: string | null;
  agent: Agent | null;
  /** Far-left control of the header, as on a chat. */
  leading?: ReactNode;
}) {
  const { t } = useT("chat");
  const paths = useWorkspacePaths();
  const { data: issue } = useQuery(issueDetailOptions(wsId, issueId));
  const run = useCardRun(issueId, agentId);
  const card = issue ? `${issue.identifier} · ${issue.title}` : "";

  if (run.task) {
    return <Run key={run.task.id} wsId={wsId} task={run.task} issue={issue} card={card} agent={agent} leading={leading} newer={run.newer ? run.openNewer : null} />;
  }
  return (
    <>
      <RunHeader agentId={agentId} card={card} leading={leading} />
      {run.failed ? (
        <CollectionPageState
          icon={CircleDashed}
          title={t(($) => $.run.load_failed)}
          actions={<Button size="sm" variant="outline" onClick={run.retry}>{t(($) => $.bots.retry)}</Button>}
        />
      ) : !run.loading && issue ? (
        <CollectionPageState
          icon={CircleDashed}
          title={t(($) => $.run.none)}
          actions={
            <AppLink href={paths.issueDetail(issueRouteRef(issue))} newTabTitle={issue.identifier} className={buttonVariants({ size: "sm", variant: "outline" })}>
              {t(($) => $.run.open_card, { card: issue.identifier })}
            </AppLink>
          }
        />
      ) : null}
    </>
  );
}

function RunHeader({ agentId, card, leading, actions }: { agentId: string | null; card: string; leading?: ReactNode; actions?: ReactNode }) {
  const paths = useWorkspacePaths();
  const { getAgentName } = useActorName();
  return (
    <BreadcrumbHeader
      leading={leading ?? false}
      className="border-b-transparent"
      separator={<span aria-hidden="true" className="shrink-0 text-faint-foreground">/</span>}
      segments={
        agentId
          ? [{
              href: paths.agentDetail(agentId),
              label: (
                <>
                  <ActorAvatar actorType="agent" actorId={agentId} size="sm" profileLink={false} showStatusDot />
                  {/* A narrow pane keeps the card's title; the face says who. */}
                  <span className="truncate @max-lg:sr-only">{getAgentName(agentId)}</span>
                </>
              ),
              className: "flex min-w-0 max-w-48 shrink items-center gap-1.5",
            }]
          : []
      }
      leaf={<h1 className="min-w-0 truncate text-body font-medium text-foreground">{card}</h1>}
      actions={actions}
    />
  );
}

function Run({ wsId, task, issue, card, agent, leading, newer }: {
  wsId: string;
  task: AgentTask;
  issue: Issue | undefined;
  card: string;
  agent: Agent | null;
  leading?: ReactNode;
  newer: (() => void) | null;
}) {
  const { t } = useT("chat");
  const settings = useRunViewStore((s) => s.settings);
  const { getAgentName } = useActorName();
  const { openReview } = usePlanHost();
  const [details, setDetails] = useState(false);
  const [sentAfter, setSentAfter] = useState(NO_IDS);
  const live = !hasEnded(task);
  const botName = getAgentName(task.agent_id);

  const messages = useTaskMessages(task, live);
  const { data: timeline = NO_ENTRIES } = useQuery(issueTimelineOptions(task.issue_id));
  const items = useMemo(() => buildTimeline(messages.data ?? []), [messages.data]);
  const steers = useMemo(() => deliveredSteersForTask(timeline, task.id), [timeline, task.id]);
  const endedAt = live ? null : task.completed_at ?? task.created_at;
  const runningTaskId = task.status === "running" ? task.id : undefined;
  const conversation = useMemo(
    () => buildRunConversation(items, steers, settings, endedAt, runningTaskId),
    [items, steers, settings, endedAt, runningTaskId],
  );

  const changes = useInfiniteQuery(fileChangesOptions(wsId, task.id));
  const files = changes.data?.pages[0]?.filesTotal ?? 0;
  const folder = useLocalFolder(wsId, task);
  const filesAction = files > 0 && (
    <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => (openReview ? openReview(task.issue_id) : setDetails(true))}>
      <FileText aria-hidden className="size-4" />
      <span className="tabular-nums">{t(($) => $.run.files, { count: files })}</span>
    </Button>
  );

  // Messages the agent has not read, and those kept for after the run.
  const unread = timeline.filter((entry) =>
    commentSupplementReceipts(entry).some((receipt) => receipt.task_id === task.id && receipt.status !== "delivered"));
  const later = timeline.filter((entry) => sentAfter.includes(entry.id));
  const footer = useMemo(
    () => (
      <>
        {unread.map((entry) => (
          <SteerMessage key={entry.id} author={{ actorType: entry.actor_type, actorId: entry.actor_id, content: entry.content ?? "" }}>
            <SteerReceipts issueId={task.issue_id} entry={entry} />
          </SteerMessage>
        ))}
        {later.map((entry) => (
          <SteerMessage key={entry.id} author={{ actorType: entry.actor_type, actorId: entry.actor_id, content: entry.content ?? "" }}>
            <span className="pr-1 text-caption text-muted-foreground">{t(($) => $.run.after_run)}</span>
          </SteerMessage>
        ))}
      </>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- both lists are read from these
    [timeline, sentAfter, task.id, task.issue_id, t],
  );

  return (
    <RunFolderContext value={folder}>
      <RunHeader
        agentId={task.agent_id}
        card={card}
        leading={leading}
        actions={
          <div className="flex items-center gap-1">
            {!conversation.activity && filesAction}
            <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => setDetails(true)}>
              <List aria-hidden className="size-4" />
              <span className="@max-md:sr-only">{t(($) => $.run.details)}</span>
            </Button>
          </div>
        }
      />
      <div className={cn("shrink-0 pt-2 pb-3", CHAT_GUTTER)}>
        <div className={CHAT_COLUMN}>
          <RunNowCard task={task} issue={issue} conversation={conversation} />
          {newer && (
            <div role="status" className="flex items-center gap-2 pt-2 text-label text-muted-foreground">
              {t(($) => $.run.newer)}
              <Button size="xs" variant="outline" className="text-foreground" onClick={newer}>{t(($) => $.run.open_newer)}</Button>
            </div>
          )}
        </div>
      </div>
      {messages.isError && !messages.data ? (
        <CollectionPageState
          icon={CircleDashed}
          title={t(($) => $.run.load_failed)}
          actions={<Button size="sm" variant="outline" onClick={() => void messages.refetch()}>{t(($) => $.bots.retry)}</Button>}
        />
      ) : messages.data ? (
        <RunRows conversation={conversation} isLive={live} footer={footer} startedAt={task.started_at} filesAction={filesAction} />
      ) : (
        <div className="flex-1" />
      )}
      <RunComposer
        issueId={task.issue_id}
        task={task}
        agent={agent?.id === task.agent_id ? agent : null}
        botName={botName}
        cardName={card}
        onSentAfterRun={(id) => setSentAfter((ids) => [...ids, id])}
      />
      {details && (
        <AgentTranscriptDialog open onOpenChange={setDetails} task={task} items={items} steers={steers} agentName={botName} isLive={live} />
      )}
    </RunFolderContext>
  );
}

/** The folder of a run that works on this computer. */
function useLocalFolder(wsId: string, task: AgentTask): string | null {
  const { daemonId } = useLocalDaemonStatus();
  const { data: runtimes } = useQuery(runtimeListOptions(wsId));
  const runtime = runtimes?.find((item) => item.id === task.runtime_id);
  if (!daemonId || runtime?.runtime_mode !== "local" || runtime.daemon_id !== daemonId) return null;
  return task.durable_work_dir || task.work_dir || null;
}
