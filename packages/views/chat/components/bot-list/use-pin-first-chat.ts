"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { chatKeys } from "@multica/core/chat/queries";
import { createLogger } from "@multica/core/logger";
import type { ChatSession } from "@multica/core/types";
import { mainChatOf } from "./bot-list-model";

const logger = createLogger("chat.ui");

/**
 * The first chat a bot gets becomes its main one, which is what a pin means.
 * Nothing waits for it: a pin that fails leaves the chat among the threads, and
 * the message on its way is not held back.
 */
export function usePinFirstChat() {
  const qc = useQueryClient();
  return useCallback(
    (session: ChatSession) => {
      const key = chatKeys.sessions(session.workspace_id);
      const known = qc.getQueryData<ChatSession[]>(key);
      // Without the list there is no telling whether the bot has a main chat.
      if (!known || mainChatOf(known, session.agent_id)) return;
      api
        .setChatSessionPinned(session.id, true)
        .catch((err) => logger.warn("pinFirstChat.error", { sessionId: session.id, err }))
        .finally(() => qc.invalidateQueries({ queryKey: key }));
    },
    [qc],
  );
}
