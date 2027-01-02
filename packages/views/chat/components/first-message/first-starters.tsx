"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { selectConversationStarters } from "@multica/core/agents";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import type { Agent, ChatSession } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { useWindowStore } from "@multica/core/window";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";
import { StudioHomeLists } from "../../../window/studio/home-lists";
import { useInStudio, useWindowHost, type WindowHost } from "../../../window/window-host";
import { mainChatOf } from "../bot-list/bot-list-model";
import { useNewcomerStarters } from "../conversation-starter-list";

const CHIP =
  "h-8 max-w-full truncate rounded-lg border border-border bg-surface px-3 py-1 text-label text-foreground outline-none transition-colors duration-150 hover:border-foreground/25 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid motion-reduce:transition-none";
/** The row under the box holds this many lines at most. */
const LINES = 2;

const talkedAt = (session: ChatSession) => session.last_message?.created_at ?? session.updated_at;

/**
 * What the window knows before any word: what waits, and the last discussion.
 * `still` while they fade, so the discussion being made does not rename them.
 */
function WindowChips({ host, still }: { host: WindowHost; still: boolean }) {
  const { t } = useT("first");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  // The number on the Pilot mode, counted once for the window.
  const waiting = useWindowStore((state) => state.counted[wsId]?.pilot) ?? 0;
  const { data: sessions } = useQuery(chatSessionsOptions(wsId));
  const last = sessions
    ?.filter((session) => session.status !== "archived" && session.title && session.last_message)
    .sort((a, b) => talkedAt(b).localeCompare(talkedAt(a)))[0];
  const { data: agents } = useQuery(agentListOptions(wsId));
  // An agent's main discussion goes by the agent: every one of them has the same title.
  const main = !!last && mainChatOf(sessions ?? [], last.agent_id)?.id === last.id;
  const name = (main && agents?.find((agent) => agent.id === last.agent_id)?.name) || last?.title;
  const live = { decisions: waiting, id: last?.id, title: name };
  const [kept, setKept] = useState(live);
  if (!still && (kept.decisions !== live.decisions || kept.id !== live.id || kept.title !== live.title)) setKept(live);
  const { decisions, id, title } = still ? kept : live;

  return (
    <>
      {decisions > 0 && (
        <button type="button" data-first-veil onClick={() => push(paths.inbox())} className={CHIP}>
          <span aria-hidden className="mr-2 inline-block size-1.5 rounded-full bg-warning align-middle" />
          {t(($) => $.decisions, { count: decisions })}
        </button>
      )}
      {id && (
        <button type="button" data-first-veil onClick={() => host.open({ kind: "chat", id })} className={cn(CHIP, "max-w-80")}>
          {t(($) => $.resume, { title })}
        </button>
      )}
    </>
  );
}

/** Takes out the starters that would start a line past the last one. */
function useLineLimit(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row || !enabled) return;
    const fit = () => {
      const chips = Array.from(row.children) as HTMLElement[];
      for (const chip of chips) chip.hidden = false;
      const tops = new Set<number>();
      const over = chips.filter((chip) => tops.add(chip.offsetTop).size > LINES);
      for (const chip of over) if (chip.hasAttribute("data-starter")) chip.hidden = true;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    // The chips of the window come and go on their own.
    const changes = typeof MutationObserver === "undefined" ? null : new MutationObserver(fit);
    changes?.observe(row, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      changes?.disconnect();
    };
  }, [enabled]);
  return ref;
}

/** The agent's starters, under the message box. */
export function FirstStarters({
  agent,
  onPick,
  hidden,
  docked,
  leavingTop,
}: {
  agent: Agent;
  onPick: (prompt: string) => void;
  /** Out of the way while an agent is being chosen. */
  hidden: boolean;
  /** The box is open at the bottom: they leave the layout. */
  docked: boolean;
  /** The message left: they fade where they stood. */
  leavingTop: number | null;
}) {
  const { t } = useT("chat");
  const host = useWindowHost();
  const wsId = useWorkspaceId();
  // The Studio frame's home has its three lists here, in place of the starters.
  const studio = useInStudio();
  const fallback = useNewcomerStarters();
  const { starters } = selectConversationStarters(agent.conversation_starters, fallback);
  const leaving = leavingTop !== null;
  const row = useLineLimit(host !== null && !studio);

  return (
    <div
      ref={row}
      data-first-overlay="below"
      role={studio ? undefined : "group"}
      aria-label={studio ? undefined : t(($) => $.conversation_starters.aria_label)}
      inert={leaving || hidden || docked}
      style={leaving ? { top: leavingTop } : undefined}
      className={cn(
        "z-10 flex flex-wrap content-start justify-center gap-2 px-5 pt-1 transition-opacity duration-150 motion-reduce:transition-none",
        leaving || docked
          ? "pointer-events-none absolute inset-x-0"
          : studio
            ? "relative max-h-[45%] shrink-0 overflow-y-auto px-6 pt-5 pb-5"
            : "relative min-h-[calc(26.5%-4rem)] flex-[1_1_0] overflow-y-auto",
        (leaving || hidden || docked) && "opacity-0",
      )}
    >
      {studio ? (
        <StudioHomeLists wsId={wsId} />
      ) : (
        <>
          {host && <WindowChips host={host} still={leaving} />}
          {starters.map((starter, index) => (
            <button key={index} type="button" data-first-veil data-starter onClick={() => onPick(starter.prompt)} className={CHIP}>
              {starter.label}
            </button>
          ))}
        </>
      )}
    </div>
  );
}
