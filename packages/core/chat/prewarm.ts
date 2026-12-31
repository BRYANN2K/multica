import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { api } from "../api";
import { defaultStorage } from "../platform";

/** How long a prepared agent may wait for the message, in seconds. */
export const PREWARM_IDLE_CHOICES = [60, 120, 300, 600] as const;

interface AgentPrewarmState {
  /** Start a discussion's agent when the person starts to write. Off by default. */
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  idleSeconds: number;
  setIdleSeconds: (idleSeconds: number) => void;
}

export const useAgentPrewarmStore = create<AgentPrewarmState>()(
  persist(
    (set) => ({
      enabled: false,
      setEnabled: (enabled) => set({ enabled }),
      idleSeconds: 120,
      setIdleSeconds: (idleSeconds) => set({ idleSeconds }),
    }),
    { name: "multica_agent_prewarm", storage: createJSONStorage(() => defaultStorage) },
  ),
);

interface DraftState {
  inputDrafts: Record<string, string>;
}

interface DraftStore {
  subscribe(listener: (state: DraftState, previous: DraftState) => void): () => void;
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The discussion whose draft was just begun, if the change is exactly that. */
function begunDraft(state: DraftState, previous: DraftState): string | null {
  if (state.inputDrafts === previous.inputDrafts) return null;
  let begun: string | null = null;
  for (const [key, draft] of Object.entries(state.inputDrafts)) {
    if (!draft.trim() || previous.inputDrafts[key]?.trim()) continue;
    // Several drafts appearing at once were restored, not written.
    if (begun) return null;
    begun = key;
  }
  return begun && SESSION_ID.test(begun) ? begun : null;
}

/** Tells the server when a message is begun, under the person's setting. A new
 *  discussion has no session yet, so there is nothing to prepare for it. */
export function watchDraftsForPrewarm(store: DraftStore): () => void {
  const asked = new Map<string, number>();
  return store.subscribe((state, previous) => {
    const { enabled, idleSeconds } = useAgentPrewarmStore.getState();
    if (!enabled) return;
    const sessionId = begunDraft(state, previous);
    if (!sessionId) return;
    // Clearing and retyping must not send a request each time.
    const now = Date.now();
    if (now - (asked.get(sessionId) ?? -Infinity) < (idleSeconds * 1000) / 2) return;
    asked.set(sessionId, now);
    // A hint: a server without it, or a lost request, costs only the head start.
    api.prewarmChatSession(sessionId, idleSeconds).catch(() => {});
  });
}
