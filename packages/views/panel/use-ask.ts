import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useCreateChatSession } from "@multica/core/chat/mutations";
import { chatKeys, chatSessionsOptions } from "@multica/core/chat/queries";
import { panelKeys, usePanelStore, type PanelView } from "@multica/core/panel";
import type { Agent } from "@multica/core/types";
import { mainChatOf } from "../chat/components/bot-list/bot-list-model";
import { usePinFirstChat } from "../chat/components/bot-list/use-pin-first-chat";
import { answerTo } from "./view-model";

const POLL_MS = 3_000;

/** Posts to the agent's main chat, making it on the first message. */
export function useSay(wsId: string, agent: Agent | null) {
  const qc = useQueryClient();
  const { mutateAsync: createSession } = useCreateChatSession();
  const pinFirst = usePinFirstChat();
  return useCallback(
    async (content: string) => {
      if (!agent) throw new Error("no agent to talk to");
      const sessions = await qc.ensureQueryData(chatSessionsOptions(wsId));
      let session = mainChatOf(sessions, agent.id);
      if (!session) {
        session = await createSession({ workspaceId: wsId, agent_id: agent.id });
        pinFirst(session);
      }
      const sent = await api.sendChatMessage(session.id, content);
      void qc.invalidateQueries({ queryKey: chatKeys.messages(session.id) });
      void qc.invalidateQueries({ queryKey: chatKeys.pendingTasks(wsId) });
      return { sessionId: session.id, taskId: sent.task_id };
    },
    [wsId, agent, qc, createSession, pinFirst],
  );
}

/** A turn that ended without a view. */
export interface NoView {
  agentId: string;
  sessionId: string;
}

/** Waits for the view that was asked for: it arrives, or the agent's turn ends without one. */
export function useAnswer(wsId: string, views: readonly PanelView[], onView: (view: PanelView) => void) {
  const qc = useQueryClient();
  const ask = usePanelStore((s) => s.ask);
  const setAsk = usePanelStore((s) => s.setAsk);
  const [answer, setAnswer] = useState<NoView | null>(null);
  const { data: ended } = useQuery({
    queryKey: ["panel", "turn", ask?.sessionId, ask?.taskId],
    queryFn: async () => {
      const pending = await api.getPendingChatTask(ask!.sessionId);
      if (pending.task_id) return false;
      // The turn is over: what it wrote is read before saying it wrote nothing.
      await qc.refetchQueries({ queryKey: panelKeys.all(wsId) });
      return true;
    },
    enabled: !!ask,
    refetchInterval: POLL_MS,
  });

  useEffect(() => {
    if (!ask) return;
    const latest = ended ? (qc.getQueryData<PanelView[]>(panelKeys.all(wsId)) ?? views) : views;
    const view = answerTo(latest, ask.before);
    if (!view && !ended) return;
    setAnswer(view ? null : { agentId: ask.agentId, sessionId: ask.sessionId });
    setAsk(null);
    if (view) onView(view);
  }, [ask, ended, views, wsId, qc, setAsk, onView]);

  return { ask, answer, dismiss: () => setAnswer(null) };
}
