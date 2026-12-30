"use client";

import { useState } from "react";
import type { Agent, ChatSession } from "@multica/core/types";
import { useChatStore } from "@multica/core/chat";
import { useSetChatSessionArchived } from "@multica/core/chat/mutations";
import { sortChatSessions } from "@multica/core/chat/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { BotList } from "../chat/components/bot-list/bot-list";
import { BotSearch } from "../chat/components/bot-list/bot-search";
import { useChatSessionPrefetch } from "../chat/components/use-chat-session-prefetch";
import { useNavigation } from "../navigation";
import { useMainAgent } from "./use-main-agent";
import { useWindowHost } from "./window-host";

/** The chats by agent: the list of the Chat page, beside whatever is on screen. */
export function SideTalk({ wsId }: { wsId: string }) {
  const paths = useWorkspacePaths();
  const { pathname, push } = useNavigation();
  const host = useWindowHost();
  const { agents, available, sessions } = useMainAgent(wsId);
  const [search, setSearch] = useState("");
  const stored = useChatStore((s) => s.activeSessionId);
  // The chat on screen, if the screen shows one.
  const onScreen = host?.place.kind === "chat" ? host.place.id : pathname === paths.chat() ? stored : null;
  const prefetch = useChatSessionPrefetch({ wsId, sessions, activeSessionId: onScreen });
  const archive = useSetChatSessionArchived();

  const onArchive = (session: ChatSession) => {
    if (session.id === onScreen) {
      // The chat on screen leaves: the one under it takes its place, as on the Chat page.
      const open = sortChatSessions(sessions.filter((s) => s.status !== "archived"));
      const at = open.findIndex((s) => s.id === session.id);
      const next = open[at + 1] ?? open[at - 1];
      if (next) push(paths.chatSession(next.id));
      else {
        useChatStore.getState().setActiveSession(null);
        push(paths.chat());
      }
    } else if (session.id === stored) useChatStore.getState().setActiveSession(null);
    archive.mutate({ sessionId: session.id, archived: true });
  };

  return (
    <>
      {/* The field sits flush in the Chat page's header; here it takes the column's padding. */}
      <div className="mb-1 flex shrink-0 rounded-lg pr-1 pl-5 focus-within:bg-surface-hover hover:bg-surface-hover">
        <BotSearch value={search} onChange={setSearch} />
      </div>
      <div className="min-h-0 flex-1">
        <BotList
          wsId={wsId}
          search={search}
          agents={available}
          allAgents={agents}
          sessions={sessions}
          activeSessionId={onScreen}
          composingAgentId={null}
          onSelectSession={(session) => {
            // Picking a chat is about writing in it: its box takes the keyboard.
            useChatStore.getState().requestComposerFocus(session.id, "page");
            push(paths.chatSession(session.id));
          }}
          onStartChat={(agent: Agent) => push(paths.chatWithAgent(agent.id))}
          onArchive={onArchive}
          onPrefetchSession={prefetch}
        />
      </div>
    </>
  );
}
