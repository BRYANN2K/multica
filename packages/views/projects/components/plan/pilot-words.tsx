"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { mainChatOf } from "../../../chat/components/bot-list/bot-list-model";
import { usePinFirstChat } from "../../../chat/components/bot-list/use-pin-first-chat";
import { ChatInput } from "../../../chat/components/chat-input";
import { ChatModelButton } from "../../../chat/components/chat-model-button";
import { ChatQuoteContext, useChatQuote } from "../../../chat/components/chat-quote";
import { useChatConversation } from "../../../chat/components/use-chat-conversation";
import { useCreateChatSession } from "@multica/core/chat/mutations";
import { useWorkspacePaths } from "@multica/core/paths";
import type { Agent, ChatMessage, ChatSession } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { MessageCircle, MessageSquare, Quote } from "@multica/ui/icons";
import { useT } from "../../../i18n";
import { useAppShell } from "../../../layout/app-shell-context";
import { useNavigation } from "../../../navigation";
import { useWindowHost } from "../../../window/window-host";
import { PilotScroll } from "./pilot-scroll";
import { useClock } from "./plan-text";

const lastReply = (messages: readonly ChatMessage[]) =>
  messages.findLast((message) => message.role === "assistant" && !message.failure_reason && message.content.trim());

/**
 * The main agent's last words under `children`, and the box to write to it.
 * One conversation for both, so that quoting fills the box.
 */
export function PilotWords({
  wsId,
  agent,
  sessions,
  children,
}: {
  wsId: string;
  agent: Agent;
  sessions: readonly ChatSession[];
  children: ReactNode;
}) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const host = useWindowHost();
  const clock = useClock();
  const create = useCreateChatSession();
  const pin = usePinFirstChat();
  // A chat made here is used before the list names it the main one.
  const [created, setCreated] = useState<{ agentId: string; sessionId: string } | null>(null);
  const creating = useRef<Promise<string> | null>(null);
  const sessionId = mainChatOf(sessions, agent.id)?.id ?? (created?.agentId === agent.id ? created.sessionId : null);

  const ensureSession = async () => {
    if (sessionId) return sessionId;
    creating.current ??= create
      .mutateAsync({ workspaceId: wsId, agent_id: agent.id })
      .then((session) => {
        pin(session);
        setCreated({ agentId: agent.id, sessionId: session.id });
        return session.id;
      })
      .finally(() => {
        creating.current = null;
      });
    return creating.current;
  };

  const conversation = useChatConversation({
    sessionId,
    agent,
    draftKeyOverride: `pilot:${agent.id}`,
    editorKeyOverride: `pilot:${agent.id}`,
    ensureSession,
    isActive: true,
    keepMessagesLoaded: true,
  });
  const reveal = useRef<((messageId: string) => boolean) | null>(null);
  const quote = useChatQuote({
    enabled: useAppShell()?.workspaceV1 ?? false,
    canQuote: conversation.canSend,
    sessionId,
    agentName: agent.name,
    messagePages: conversation.messagePagesSource,
    revealRef: reveal,
    inputRef: conversation.inputRef,
  });
  const messages = conversation.messages;
  const last = useMemo(() => lastReply(messages ?? []), [messages]);

  const cite = (message: ChatMessage) => {
    if (quote?.onQuote) quote.onQuote(message);
    else conversation.insertIntoDraft(`${message.content.trim().replace(/^/gm, "> ")}\n\n`);
    conversation.inputRef.current?.focus();
  };
  const openChat = () => {
    if (!sessionId) return push(paths.chatWithAgent(agent.id));
    if (host) host.open({ kind: "chat", id: sessionId });
    else push(paths.chatSession(sessionId));
  };

  return (
    <ChatQuoteContext.Provider value={quote}>
      <PilotScroll>
          {children}
          {(last || conversation.isRunning) && (
            <section aria-label={t(($) => $.words.title, { agent: agent.name })} className="flex flex-col gap-2">
              <p className="flex items-center gap-2 text-caption text-muted-foreground">
                <MessageSquare aria-hidden className="size-4" />
                <span className="text-foreground">{agent.name}</span>
                {conversation.isRunning ? <span role="status">{t(($) => $.words.replying)}</span> : last && <span>{clock(last.created_at)}</span>}
              </p>
              {last && (
                <>
                  <p className="line-clamp-6 text-body break-words whitespace-pre-line text-foreground">{last.content.trim()}</p>
                  <div className="-ml-2 flex items-center gap-2">
                    <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={!conversation.canSend} onClick={() => cite(last)}>
                      <Quote />
                      {t(($) => $.words.quote)}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={openChat}>
                      <MessageCircle />
                      {t(($) => $.words.open)}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}
      </PilotScroll>
      {/* A child of the page's column itself: the composer caps its height against it. */}
      <ChatInput
        ref={conversation.inputRef}
        optimisticClear
        onSend={(content, attachmentIds, commitInput, attachments, options) =>
          conversation.handleSend(content, attachmentIds, commitInput, attachments, options)
        }
        restoreDraftRequest={conversation.restoreDraftRequest}
        restoreDeferredMessage={conversation.restoreDeferredMessage}
        onRestoreDraftApplied={conversation.handleRestoreDraftApplied}
        draftInsertRequest={conversation.draftInsertRequest}
        onDraftInsertApplied={conversation.handleDraftInsertApplied}
        uploadEnabled={conversation.uploadEnabled}
        onStop={conversation.handleStop}
        isRunning={conversation.isRunning}
        canStopSubmitting={conversation.canStopInFlightSend}
        allowSubmitWhileRunning={conversation.allowSubmitWhileRunning}
        canSteerWhileRunning={conversation.canSteerWhileRunning}
        hasOrderedFollowUps={conversation.hasOrderedFollowUps}
        disabled={conversation.inputDisabled}
        noAgent={conversation.inputNoAgent}
        agentArchived={conversation.isAgentArchived}
        agentAccessRevoked={conversation.isAgentAccessRevoked}
        agentRuntimeRequired={conversation.isAgentRuntimeRequired}
        agentName={agent.name}
        placeholderOverride={t(($) => $.words.placeholder, { agent: agent.name })}
        slashSkills={conversation.slashSkills}
        modelControl={conversation.isAgentArchived ? null : <ChatModelButton agent={agent} />}
        draftKeyOverride={conversation.draftKeyOverride}
        editorKeyOverride={conversation.editorKeyOverride}
        chatSessionId={sessionId ?? undefined}
      />
    </ChatQuoteContext.Provider>
  );
}
