"use client";

import type { Agent } from "@multica/core/types";
import { ChatConversationBody } from "./components/chat-conversation-body";
import { useChatConversation } from "./components/use-chat-conversation";
import { useSuppressChatFab } from "./floating-chat-visibility";

/** One conversation with one agent, for a surface that shows its work beside it. */
export function AgentChat({ agent, sessionId }: { agent: Agent | null; sessionId: string }) {
  const draftKey = `agent-chat:${sessionId}`;
  const conversation = useChatConversation({
    sessionId,
    agent,
    draftKeyOverride: draftKey,
    editorKeyOverride: draftKey,
  });
  useSuppressChatFab(true);
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-page-canvas @container">
      <ChatConversationBody
        conversation={conversation}
        emptyState={null}
        showMinimap={false}
        allowBodyFocusRedirect={false}
      />
    </section>
  );
}
