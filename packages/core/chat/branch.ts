import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import type { ChatSession } from "../types";
import { chatKeys } from "./queries";

interface BranchChatInput {
  sessionId: string;
  messageId: string;
  /** Names the new chat after the one it comes from. */
  name: (title: string) => string;
}

/** Opens a new chat that continues from an earlier answer of another one. */
export function useBranchChatSession() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ sessionId, messageId, name }: BranchChatInput) => {
      const source = qc
        .getQueryData<ChatSession[]>(chatKeys.sessions(wsId))
        ?.find((session) => session.id === sessionId);
      // A branch of a branch keeps the name it already has.
      const title = source?.title && !source.branched_from ? name(source.title) : "";
      return api.branchChatSession(sessionId, { message_id: messageId, title });
    },
    // Listed before it opens: a chat page leaves a session its list does not know.
    onSuccess: (session) =>
      qc.setQueryData<ChatSession[]>(chatKeys.sessions(wsId), (old) =>
        old && !old.some((known) => known.id === session.id) ? [session, ...old] : old,
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: chatKeys.sessions(wsId) }),
  });
}
