"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAgentPresenceDetail } from "@multica/core/agents";
import { autopilotListOptions } from "@multica/core/autopilots/queries";
import { docTreeOptions } from "@multica/core/docs";
import { useV1SidebarPrefs } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import { forYou, type PlanCard } from "@multica/core/projects/plan";
import type { Agent, ChatSession } from "@multica/core/types";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { FileText, Zap, type IconComponent } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { mainChatOf } from "../chat/components/bot-list/bot-list-model";
import { ActorAvatar } from "../common/actor-avatar";
import { BotRing } from "../common/bot-ring";
import { useHostNav } from "../extensions";
import { useT } from "../i18n";
import { AppLink, useNavigation } from "../navigation";
import { SIDE_FOCUS, SIDE_ICON_BUTTON } from "./side-styles";
import { useMainAgent, useProjectPlace } from "./use-main-agent";

function Door({ href, icon: Icon, label, badge }: { href: string; icon: IconComponent; label: string; badge?: ReactNode }) {
  const { pathname } = useNavigation();
  return (
    <TooltipHint label={label} side="bottom">
      <AppLink href={href} aria-label={label} aria-current={pathname === href ? "page" : undefined} className={SIDE_ICON_BUTTON}>
        <Icon aria-hidden className="size-4" />
        {badge && (
          <span className="pointer-events-none absolute -top-1 -right-1 flex min-w-4 justify-center rounded-full bg-popover px-1 ring-1 ring-border empty:hidden">
            {badge}
          </span>
        )}
      </AppLink>
    </TooltipHint>
  );
}

/** Ways into the pages that hold work: the host's own, documents, automations. */
export function SideDoors({ wsId }: { wsId: string }) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const pages = useHostNav().filter((page) => page.sidebar !== false);
  const { data: docs } = useQuery({ ...docTreeOptions(wsId), select: (tree) => tree.docs.length });
  const { data: automations } = useQuery(autopilotListOptions(wsId));
  // What the person hid from the sidebar stays hidden here.
  const { showDocs, showAutomation } = useV1SidebarPrefs(wsId);
  const counted = (label: string, count: number | undefined) =>
    count ? t(($) => $.side.counted, { label, count }) : label;

  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      {pages.map(({ path, label, icon, Badge }) => (
        <Door key={path} href={paths.host(path)} icon={icon} label={label} badge={Badge ? <Badge /> : null} />
      ))}
      {showDocs && <Door href={paths.docs()} icon={FileText} label={counted(t(($) => $.side.documents), docs)} />}
      {showAutomation && (
        <Door href={paths.autopilots()} icon={Zap} label={counted(t(($) => $.side.automations), automations?.length)} />
      )}
    </div>
  );
}

/** The agent the window speaks to, what it is doing, and the way to its main chat. */
export function SideAgent({ wsId, cards }: { wsId: string; cards: readonly PlanCard[] }) {
  const { main, sessions } = useMainAgent(wsId, useProjectPlace());
  if (!main) return null;
  return <MainAgent wsId={wsId} agent={main} sessions={sessions} waiting={forYou(cards).length > 0} />;
}

function MainAgent({
  wsId,
  agent,
  sessions,
  waiting,
}: {
  wsId: string;
  agent: Agent;
  sessions: readonly ChatSession[];
  waiting: boolean;
}) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const presence = useAgentPresenceDetail(wsId, agent.id);
  const chat = mainChatOf(sessions, agent.id);
  const known = presence === "loading" ? null : presence;
  const state = waiting
    ? "waiting"
    : !known
      ? null
      : known.workload === "working"
        ? "working"
        : known.availability === "offline"
          ? "offline"
          : known.workload === "queued"
            ? "queued"
            : "ready";

  return (
    <AppLink
      href={chat ? paths.chatSession(chat.id) : paths.chatWithAgent(agent.id)}
      className={cn("flex min-w-0 items-center gap-2 rounded-lg py-1 pr-2 pl-1 hover:bg-surface-hover", SIDE_FOCUS)}
    >
      <span className="relative flex shrink-0">
        <ActorAvatar actorType="agent" actorId={agent.id} size="lg" />
        <BotRing state={state === "waiting" ? "wait" : state === "working" ? "work" : "rest"} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-body font-semibold text-foreground">{agent.name}</span>
        {state && <span className="truncate text-caption text-muted-foreground">{t(($) => $.side.agent[state])}</span>}
      </span>
    </AppLink>
  );
}
