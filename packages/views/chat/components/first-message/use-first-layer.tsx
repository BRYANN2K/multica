"use client";

import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { DRAFT_NEW_SESSION } from "@multica/core/chat";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { taskMessagesOptions } from "@multica/core/chat/queries";
import type { Project } from "@multica/core/types";
import { useT } from "../../../i18n";
import type { ChatConversationStageInput } from "../use-chat-conversation";
import { FirstBackdrop } from "./first-backdrop";
import { FirstHero } from "./first-hero";
import { FirstStarters } from "./first-starters";
import { SoulFlight } from "./soul-flight";
import { useFirstScreen, type FirstPhase, type FirstScreenOptions } from "./use-first-screen";

// Always a box of its own: turning it into `contents` once the crossing ends
// leaves the list, a size container, unpainted in Chromium.
const MESSAGES: Record<FirstPhase, string> = {
  off: "flex min-h-0 flex-1 flex-col",
  first: "hidden",
  leaving: "flex min-h-0 flex-1 flex-col opacity-0",
  landing: "flex min-h-0 flex-1 flex-col transition-opacity duration-200 ease-ui-out motion-reduce:transition-none",
};

/**
 * The first screen of an empty chat, laid around the composer so that the
 * composer itself stays where it is mounted.
 */
export function useFirstLayer({
  options,
  conversation,
  listKey,
  stageRef,
  projects = [],
  projectId,
  onProjectChange,
  projectUpdating = false,
}: {
  /** Absent where a chat keeps the compact look, or has a screen of its own. */
  options: FirstScreenOptions | undefined;
  conversation: ChatConversationStageInput;
  listKey: string;
  stageRef: RefObject<HTMLDivElement | null>;
  projects?: Project[];
  projectId: string | null;
  onProjectChange?: (projectId: string | null) => void;
  projectUpdating?: boolean;
}) {
  const { agent, showSkeleton, hasMessages, messagesFailed, visibleMessages, pendingTask, sessionId } = conversation;
  const { t } = useT("first");
  const scene = useChatLookStore((s) => s.firstScene);
  const souls = useChatLookStore((s) => s.souls);
  const enabled = Boolean(options && agent);
  const { phase, spots, start, cancel, arrive } = useFirstScreen({
    enabled,
    empty: !showSkeleton && !hasMessages && !messagesFailed,
    listKey,
    scene,
    stageRef,
  });

  const [picking, setPicking] = useState(false);
  const [lookedId, setLookedId] = useState("");
  const [panelOpen, setPanelOpen] = useState(false);
  if (picking && phase !== "first") setPicking(false);
  const looked = picking ? options?.agents.find((other) => other.id === lookedId) : undefined;

  // An answer already coming in is shown at once, whatever the camera does.
  const { data: streamed } = useQuery({
    ...taskMessagesOptions(phase === "leaving" ? (pendingTask?.task_id ?? "") : ""),
    enabled: false,
  });
  const answered =
    phase === "leaving" &&
    (Boolean(streamed?.length) || Boolean(visibleMessages?.some((message) => message.role === "assistant")));
  useEffect(() => {
    if (answered) arrive();
  }, [answered, arrive]);

  const send = async (run: () => Promise<boolean>): Promise<boolean> => {
    if (phase !== "first") return run();
    start();
    try {
      const accepted = await run();
      if (!accepted) cancel();
      return accepted;
    } catch (error) {
      cancel();
      throw error;
    }
  };

  let above: ReactNode = null;
  let below: ReactNode = null;
  if (phase !== "off" && options && agent) {
    above = (
      <>
        {scene && (
          <FirstBackdrop
            stageRef={stageRef}
            phase={phase}
            agent={looked ?? agent}
            picking={picking}
            panelOpen={panelOpen}
            draftKey={conversation.draftKeyOverride ?? sessionId ?? DRAFT_NEW_SESSION}
            onArrived={arrive}
          />
        )}
        {phase !== "landing" && (
          <FirstHero
            agent={agent}
            options={{
              ...options,
              onChooseAgent: (chosen) =>
                chosen.id === agent.id ? conversation.requestInputFocus() : options.onChooseAgent(chosen),
            }}
            projects={projects}
            projectId={projectId}
            onProjectChange={onProjectChange}
            projectDisabled={conversation.inputDisabled || projectUpdating}
            picking={picking}
            onPickingChange={setPicking}
            lookedId={lookedId}
            onLook={setLookedId}
            leavingHeight={phase === "leaving" ? (spots?.heroHeight ?? 0) : null}
          />
        )}
        {phase === "landing" && scene && souls && <SoulFlight agent={agent} stageRef={stageRef} />}
      </>
    );
    if (phase !== "landing") {
      below = (
        <FirstStarters
          agent={agent}
          onPick={conversation.sendConversationStarter}
          hidden={picking}
          leavingTop={phase === "leaving" ? (spots?.belowTop ?? 0) : null}
        />
      );
    }
  }

  return {
    phase,
    above,
    below,
    send,
    /** The composer is another part's: it takes the props it knows. */
    composerProps: {
      placeholderOverride: phase === "first" ? t(($) => $.placeholder) : undefined,
      onModelPanelOpenChange: setPanelOpen,
    } as { placeholderOverride?: string; onModelPanelOpenChange?: (open: boolean) => void },
    className:
      phase === "off"
        ? undefined
        : phase === "first" && scene
          ? "isolate [&_[data-slot=chat-input-surface]]:bg-surface/85 [&_[data-slot=chat-input-surface]]:backdrop-blur-xl"
          : "isolate",
    messagesClassName: MESSAGES[phase],
  };
}
