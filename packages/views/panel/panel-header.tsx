"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import type { Agent } from "@multica/core/types";
import { agentListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { useBotList } from "../chat/components/bot-list/use-bot-list";
import { ActorAvatar } from "../common/actor-avatar";
import { BotRing, type BotRingState } from "../common/bot-ring";
import { useLocale, useT } from "../i18n";

/** The main agent: its picture and state, who it directs, what it runs on. */
export function PanelHeader({ wsId, agent }: { wsId: string; agent: Agent }) {
  const { t } = useT("panel");
  const locale = useLocale();
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));
  const { data: sessions = [] } = useQuery(chatSessionsOptions(wsId));
  const one = useMemo(() => [agent], [agent]);
  const state = useBotList(wsId, one, sessions).list.bots[0]?.state.kind ?? "idle";
  const ring: BotRingState = state === "working" || state === "answering" ? "work" : state === "failed" ? "failed" : "rest";

  const directed = new Set(
    squads
      .filter((squad) => !squad.archived_at && squad.leader_id === agent.id)
      .flatMap((squad) => squad.member_preview ?? [])
      .filter((member) => member.member_type === "agent" && member.member_id !== agent.id)
      .map((member) => member.member_id),
  );
  const names = agents.filter((other) => directed.has(other.id) && !other.archived_at).map((other) => other.name);

  return (
    <header className="flex min-w-0 items-center gap-4 px-4 pt-4">
      <span className="relative shrink-0">
        <ActorAvatar actorType="agent" actorId={agent.id} size="2xl" />
        <BotRing state={ring} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-title-sm font-semibold">{agent.name}</h2>
        {/* The ring says it with a colour; this says it in words. */}
        {state !== "idle" && <p className="sr-only">{t(($) => $.state[state])}</p>}
        {names.length > 0 ? (
          <p className="truncate text-caption text-muted-foreground" title={new Intl.ListFormat(locale).format(names)}>
            {t(($) => $.directs, { names: new Intl.ListFormat(locale).format(names) })}
          </p>
        ) : (
          agent.description && <p className="truncate text-caption text-muted-foreground">{agent.description}</p>
        )}
        {agent.model && <p className="truncate text-caption text-muted-foreground/70">{agent.model}</p>}
      </div>
    </header>
  );
}
