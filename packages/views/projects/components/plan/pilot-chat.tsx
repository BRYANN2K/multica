"use client";

// A question an agent asked in a discussion, answered where it is read: the
// same choices as in the discussion, sent as the person's own message.

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useMarkChatSessionRead } from "@multica/core/chat/mutations";
import { chatKeys, chatMessagesPageOptions } from "@multica/core/chat/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import type { ChatSession } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { MessageCircle } from "@multica/ui/icons";
import { ReadonlyContent } from "../../../editor";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";
import { useWindowHost } from "../../../window/window-host";

/** Opens a discussion where the window keeps them, else on its page. */
export function useOpenDiscussion() {
  const host = useWindowHost();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  return (sessionId: string) => (host ? host.open({ kind: "chat", id: sessionId }) : push(paths.chatSession(sessionId)));
}

export function ChatQuestionBody({ session, onDone }: { session: ChatSession; onDone: () => void }) {
  const { t } = useT("pilot");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const open = useOpenDiscussion();
  const markRead = useMarkChatSessionRead();
  const messages = useInfiniteQuery(chatMessagesPageOptions(session.id));
  // The first page holds the newest messages, oldest first.
  const asked = messages.data?.pages[0]?.messages.findLast((m) => m.role === "assistant");
  const choices = asked?.quick_actions?.filter((action) => action.choice) ?? [];
  const answer = useMutation({
    // Sent now or not at all: never later, when the network comes back.
    networkMode: "always",
    mutationFn: (label: string) => api.sendChatMessage(session.id, label),
    onSuccess: () => {
      markRead.mutate(session.id);
      onDone();
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: chatKeys.sessions(wsId) }),
        qc.invalidateQueries({ queryKey: chatKeys.messagesPage(session.id) }),
        qc.invalidateQueries({ queryKey: chatKeys.messages(session.id) }),
      ]),
  });

  return (
    <>
      {messages.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : asked?.content.trim() ? (
        <div className="rounded-xl bg-card p-4 ring-1 ring-border">
          <ReadonlyContent content={asked.content} />
        </div>
      ) : (
        <p role="status" className="text-body text-muted-foreground">
          {t(($) => $.detail.no_reply)}
        </p>
      )}
      {choices.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {choices.map((choice, index) => (
            <Button
              key={`${choice.label}-${index}`}
              size="sm"
              variant={choice.primary || (index === 0 && !choices.some((c) => c.primary)) ? "default" : "outline"}
              className="h-auto min-h-7 max-w-full py-1 text-left whitespace-normal"
              disabled={answer.isPending}
              onClick={(event) => {
                // The second click of a double one is meant for nothing.
                if (event.detail < 2) answer.mutate(choice.label);
              }}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      )}
      {answer.isError && (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.detail.not_sent)}
        </p>
      )}
      <div>
        <Button size="sm" variant={choices.length > 0 ? "outline" : "default"} onClick={() => open(session.id)}>
          <MessageCircle />
          {t(($) => $.detail.open_chat)}
        </Button>
      </div>
    </>
  );
}
