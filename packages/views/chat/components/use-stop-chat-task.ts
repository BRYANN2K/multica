"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { chatKeys } from "@multica/core/chat/queries";
import { createLogger } from "@multica/core/logger";
import { removeChatMessageFromCaches } from "@multica/core/realtime";
import type { PendingChatTasksResponse } from "@multica/core/types";

const apiLogger = createLogger("chat.api");

/** Stops a chat's reply from a list row, without opening the chat. */
export function useStopChatTask(wsId: string) {
  const queryClient = useQueryClient();
  const [stoppingTaskId, setStoppingTaskId] = useState<string | null>(null);

  const stopTask = (sessionId: string, taskId: string, onSettled?: () => void) => {
    setStoppingTaskId(taskId);
    queryClient.setQueryData<PendingChatTasksResponse>(chatKeys.pendingTasks(wsId), (current) => {
      if (!current) return current;
      return { ...current, tasks: current.tasks.filter((item) => item.task_id !== taskId) };
    });
    queryClient.setQueryData(chatKeys.pendingTask(sessionId), {});
    queryClient.invalidateQueries({ queryKey: chatKeys.messages(sessionId) });
    queryClient.invalidateQueries({ queryKey: chatKeys.messagesPage(sessionId) });

    api.cancelTaskById(taskId).then(
      (result) => {
        const restored = result.cancelled_chat_message;
        if (restored?.restore_to_input) {
          removeChatMessageFromCaches(queryClient, restored.chat_session_id, restored.message_id);
        }
        apiLogger.info("cancelTask.success (list row)", { taskId, sessionId });
      },
      (err) =>
        apiLogger.warn("cancelTask.error (list row; task may have already finished)", {
          taskId,
          sessionId,
          err,
        }),
    ).finally(() => {
      queryClient.invalidateQueries({ queryKey: chatKeys.pendingTasks(wsId) });
      queryClient.invalidateQueries({ queryKey: chatKeys.pendingTask(sessionId) });
      setStoppingTaskId(null);
      onSettled?.();
    });
  };

  return { stopTask, stoppingTaskId };
}
