"use client";

// Who works on what, and each agent's ways in: what the side list said of
// agents, behind the agents' faces.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useChatStore } from "@multica/core/chat";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { stepName } from "@multica/core/factory/step-name";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { useSideListStore } from "@multica/core/window";
import { Archive, Bot, List, MessageCircle, MessageSquarePlus, Pause, Settings, Square } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { UnreadBadge } from "../../chat/components/bot-list/thread-row";
import { useBotList } from "../../chat/components/bot-list/use-bot-list";
import { ActorAvatar } from "../../common/actor-avatar";
import { useT } from "../../i18n";
import { useStatusLabel } from "../../issues/utils/status-label";
import { AppLink } from "../../navigation";
import { usePlan } from "../../projects/components/plan/use-plan";
import { ProviderLogo } from "../../runtimes/components/provider-logo";
import { agentsInOrder } from "../agents-model";
import { discussionsPath, newDiscussionPath } from "../discussions-path";
import { useSideAgentEntries } from "../side-agents";
import { useRunningRuns, type RunRow } from "../side-running";
import { StopAllDialog, stoppable } from "../stop-all-dialog";
import { useMainAgent } from "../use-main-agent";
import { MENU_ACTION, MENU_ACTIONS, MENU_HEADING, MENU_ITEM, MENU_LINE, MENU_ROW, MENU_RULE, StudioMenuShell } from "./menu-shell";

/** The faces the button shows before it counts the others. */
const FACES = 4;

function Content({ wsId, onStopAll }: { wsId: string; onStopAll: () => void }) {
  const { t } = useT("window");
  const { t: tPilot } = useT("pilot");
  const { t: tChat } = useT("chat");
  const paths = useWorkspacePaths();
  const plan = usePlan(wsId);
  const statusLabel = useStatusLabel(wsId);
  const { available, sessions, presence, agentsRead, titles, entries } = useSideAgentEntries(wsId, plan.cards);
  const { runs, stop } = useRunningRuns(
    wsId,
    available,
    sessions,
    entries.flatMap((entry) => entry.bot.cards),
  );
  const { data: runtimes } = useQuery(runtimeListOptions(wsId));

  // "Implement, EX-12": the step the run is at, then its task.
  const doing = (run: RunRow) => {
    const issue = plan.cards.find((card) => card.issue.id === run.task.issue_id)?.issue;
    return issue
      ? [stepName(plan.workflowOf(issue), issue.status, statusLabel(issue.status)), issue.identifier].filter(Boolean).join(", ")
      : run.name;
  };

  const stopButton = (taskId: string, name: string) => (
    <button
      type="button"
      aria-label={t(($) => $.side.stop_run, { name })}
      title={t(($) => $.side.stop_run, { name })}
      disabled={stop.isPending && stop.variables === taskId}
      onClick={() => stop.mutate(taskId)}
      className={cn(MENU_ACTION, "hover:bg-destructive/10 hover:text-destructive disabled:opacity-50")}
    >
      <Square aria-hidden className="size-3 fill-current" />
    </button>
  );

  return (
    <>
      <h3 className={MENU_HEADING}>{t(($) => $.side.agents)}</h3>
      {entries.length === 0 && (
        <p className="px-2 py-1 text-caption text-muted-foreground">
          {agentsRead.isError ? t(($) => $.side.agents_failed) : agentsRead.isPending ? null : t(($) => $.side.no_agent)}
        </p>
      )}
      {entries.map(({ bot, rank, unread, runs: own }) => {
        const { agent, main } = bot;
        const archived = sessions.filter((s) => s.agent_id === agent.id && s.status === "archived").length;
        const offline = presence.byAgent.get(agent.id)?.availability === "offline";
        const provider = runtimes?.find((runtime) => runtime.id === agent.runtime_id)?.provider;
        const asked = own.find((run) => run.waits);
        const [now, ...others] = runs.filter((run) => run.task.agent_id === agent.id);
        const discussion = main ? paths.chatSession(main.id) : newDiscussionPath(paths.chatWithAgent(agent.id));
        const focus = () => main && useChatStore.getState().requestComposerFocus(main.id, "page");
        // The line leads to what the agent waits on or does, else to its discussion.
        const href = asked
          ? paths.issueDetail(issueRouteRef({ id: asked.issueId, identifier: plan.cards.find((c) => c.issue.id === asked.issueId)?.issue.identifier ?? null }))
          : (now?.href ?? discussion);
        const said =
          rank === "waiting"
            ? [tPilot(($) => $.side.agent.waiting), asked && titles.get(asked.issueId)].filter(Boolean).join(", ")
            : ((now && doing(now)) ??
              (rank === "working"
                ? tPilot(($) => $.side.agent.working)
                : offline
                  ? tPilot(($) => $.side.agent.offline)
                  : t(($) => $.studio.idle)));
        return (
          <div key={agent.id} data-studio-agent={agent.id}>
            <div data-menu-line className={MENU_LINE}>
              <AppLink href={href} onClick={href === discussion ? focus : undefined} className={MENU_ITEM}>
                <ActorAvatar actorType="agent" actorId={agent.id} size="md" profileLink={false} />
                <span className="min-w-0 flex-1" title={now?.name}>
                  <span className="block truncate">{agent.name}</span>
                  <span className={cn("block truncate text-caption", rank === "waiting" ? "text-warning" : "text-muted-foreground")}>{said}</span>
                </span>
                {others.length > 0 && (
                  <span title={others.map((run) => run.name).join("\n")} className="shrink-0 text-caption text-muted-foreground tabular-nums">
                    <span aria-hidden>+{others.length}</span>
                    <span className="sr-only">{t(($) => $.studio.more_runs, { count: others.length })}</span>
                  </span>
                )}
                <UnreadBadge count={unread} />
                {provider && <ProviderLogo provider={provider} className="size-3.5 shrink-0" />}
              </AppLink>
              <div className={MENU_ACTIONS}>
                {now && stopButton(now.task.id, now.name)}
                {href !== discussion && (
                  <AppLink href={discussion} onClick={focus} aria-label={`${t(($) => $.modes.talk)}: ${agent.name}`} title={t(($) => $.modes.talk)} className={MENU_ACTION}>
                    <MessageCircle aria-hidden className="size-4" />
                  </AppLink>
                )}
                <AppLink href={newDiscussionPath(paths.chatWithAgent(agent.id))} aria-label={tChat(($) => $.bots.new_thread, { bot: agent.name })} title={t(($) => $.side.new_discussion)} className={MENU_ACTION}>
                  <MessageSquarePlus aria-hidden className="size-4" />
                </AppLink>
                <AppLink href={discussionsPath(paths.chat(), agent.id)} aria-label={`${t(($) => $.side.all_discussions)}: ${agent.name}`} title={t(($) => $.side.all_discussions)} className={MENU_ACTION}>
                  <List aria-hidden className="size-4" />
                </AppLink>
                {archived > 0 && (
                  <AppLink href={discussionsPath(paths.chat(), agent.id, "archived")} aria-label={`${t(($) => $.side.archives, { count: archived })}: ${agent.name}`} title={t(($) => $.side.archives, { count: archived })} className={MENU_ACTION}>
                    <Archive aria-hidden className="size-4" />
                  </AppLink>
                )}
                <AppLink href={paths.agentDetail(agent.id)} aria-label={`${t(($) => $.side.agent_settings)}: ${agent.name}`} title={t(($) => $.side.agent_settings)} className={MENU_ACTION}>
                  <Settings aria-hidden className="size-4" />
                </AppLink>
              </div>
            </div>
          </div>
        );
      })}
      {/* The list scrolls, these two stay. */}
      <div className="sticky -bottom-1.5 -mx-1.5 -mb-1.5 bg-popover px-1.5 pb-1.5">
        <div aria-hidden className={MENU_RULE} />
        <button type="button" onClick={onStopAll} className={MENU_ROW}>
          <Pause aria-hidden className="size-4 shrink-0" />
          {t(($) => $.studio.pause_all)}
        </button>
        <AppLink href={paths.agents()} className={MENU_ROW}>
          <Bot aria-hidden className="size-4 shrink-0" />
          {t(($) => $.side.all_agents)}
        </AppLink>
      </div>
    </>
  );
}

export function StudioAgentsMenu({ wsId }: { wsId: string }) {
  const { t } = useT("window");
  const [stopAll, setStopAll] = useState(false);
  const { data: tasks } = useQuery(agentTaskSnapshotOptions(wsId));
  const { available, sessions } = useMainAgent(wsId);
  const { list } = useBotList(wsId, available, sessions);
  const order = useSideListStore((s) => s.agentOrder[wsId]);
  const faces = agentsInOrder(list.bots.map((bot) => ({ bot })), order ?? []).slice(0, FACES);
  const working = stoppable(tasks ?? []).running.length;
  const label = t(($) => $.side.agents);
  const atWork = working > 0 ? t(($) => $.side.at_work, { count: working }) : null;
  return (
    <>
      <StudioMenuShell
        label={atWork ? `${label}, ${atWork}` : label}
        align="end"
        className="w-82.5 p-1.5"
        triggerClassName="px-1.5"
        trigger={
          faces.length ? (
            <>
              <span aria-hidden className="flex -space-x-1.5 max-[960px]:[&>*:nth-child(n+3)]:hidden">
                {faces.map(({ bot }) => (
                  <ActorAvatar key={bot.agent.id} actorType="agent" actorId={bot.agent.id} size="sm" profileLink={false} showStatusDot />
                ))}
              </span>
              {list.bots.length > FACES && <span aria-hidden className="text-caption tabular-nums">+{list.bots.length - FACES}</span>}
            </>
          ) : (
            <Bot aria-hidden className="size-4 shrink-0" />
          )
        }
      >
        {(close) => (
          <Content
            wsId={wsId}
            onStopAll={() => {
              close();
              setStopAll(true);
            }}
          />
        )}
      </StudioMenuShell>
      {/* Outside the menu, which is gone by the time the dialog asks. */}
      <StopAllDialog wsId={wsId} open={stopAll} onOpenChange={setStopAll} />
    </>
  );
}
