"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform/storage";

interface BotListState {
  /** Bots whose chats and cards are folded away, on this machine. */
  folded: Record<string, true>;
  toggleFolded: (agentId: string) => void;
}

export const useBotListStore = create<BotListState>()(
  persist(
    (set) => ({
      folded: {},
      toggleFolded: (agentId) =>
        set((state) => {
          const { [agentId]: wasFolded, ...rest } = state.folded;
          return { folded: wasFolded ? rest : { ...rest, [agentId]: true } };
        }),
    }),
    {
      name: "multica_chat_bot_list",
      storage: createJSONStorage(() => defaultStorage),
      partialize: ({ folded }) => ({ folded }),
    },
  ),
);
