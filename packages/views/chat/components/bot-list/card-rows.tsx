"use client";

import { useState } from "react";
import { ChevronRight, CircleDashed, Clock } from "@multica/ui/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { useWorkspacePaths } from "@multica/core/paths";
import { AppLink, useNavigation } from "../../../navigation";
import { useT } from "../../../i18n";
import type { BotCard } from "./bot-list-model";
import { BOT_CHILD_ROW_CLASS } from "./row-styles";

/** A card under its bot. It opens the run the bot has on it. */
export function CardRow({ card, agentId }: { card: BotCard; agentId: string }) {
  const { t } = useT("chat");
  const paths = useWorkspacePaths();
  const { searchParams } = useNavigation();
  const isCurrent = searchParams.get("run") === card.issueId && searchParams.get("by") === agentId;
  return (
    <AppLink
      href={paths.chatRun(card.issueId, agentId)}
      newTabTitle={card.identifier ?? undefined}
      data-bot-card={card.issueId}
      aria-current={isCurrent || undefined}
      className={cn(BOT_CHILD_ROW_CLASS, isCurrent ? "bg-accent text-foreground" : "hover:bg-accent/50")}
    >
      {card.state === "running" ? (
        <Spinner aria-label={t(($) => $.bots.card_running)} className="size-3.5 text-success" />
      ) : card.state === "queued" ? (
        <Clock aria-label={t(($) => $.bots.card_queued)} className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <CircleDashed aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      {card.identifier && (
        <span className="shrink-0 text-caption font-semibold text-muted-foreground">
          {card.identifier}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{card.title ?? (card.identifier ? "" : "…")}</span>
    </AppLink>
  );
}

/** The cards a blocker holds, in one row until asked for. */
export function BlockedCards({ cards, agentId, forceOpen }: { cards: BotCard[]; agentId: string; forceOpen: boolean }) {
  const { t } = useT("chat");
  const [opened, setOpened] = useState(false);
  if (cards.length === 0) return null;
  const open = opened || forceOpen;
  return (
    <Collapsible open={open} onOpenChange={setOpened}>
      <CollapsibleTrigger
        className={cn(BOT_CHILD_ROW_CLASS, "text-muted-foreground hover:bg-accent/50")}
      >
        <CircleDashed aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {t(($) => $.bots.cards_waiting, { count: cards.length })}
        </span>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {cards.map((card) => (
          <CardRow key={card.issueId} card={card} agentId={agentId} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}
